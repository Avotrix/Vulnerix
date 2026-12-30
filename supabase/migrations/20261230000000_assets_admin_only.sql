-- Assets and Clients (PCs, their software and vulnerabilities, client names, enrolment tokens, agent log)
-- cover the whole installation. Until now every signed-in account could read and change them, so companies
-- that share one Vulnerix could see each other's PCs. Now only admins can, unless the server owner opens
-- the section to all accounts (docs/security.md, "Who can see Assets and Clients").

CREATE OR REPLACE FUNCTION public.can_use_assets() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT coalesce(auth.role() = 'service_role', false) OR public.is_admin()
      OR (auth.uid() IS NOT NULL AND EXISTS (SELECT 1 FROM vulnerix_config WHERE k = 'assets_open_to' AND v = 'all'))
$$;
REVOKE ALL ON FUNCTION public.can_use_assets() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.can_use_assets() TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.vx_require_assets() RETURNS void
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT public.can_use_assets() THEN RAISE EXCEPTION 'admin only' USING ERRCODE = '42501'; END IF;
END $$;
REVOKE ALL ON FUNCTION public.vx_require_assets() FROM PUBLIC, anon, authenticated;

-- Tables: row access
DROP POLICY IF EXISTS tenants_select_auth ON public.tenants;
CREATE POLICY tenants_select_auth ON public.tenants FOR SELECT TO authenticated USING ((SELECT public.can_use_assets()));
DROP POLICY IF EXISTS enrollment_tokens_select_auth ON public.enrollment_tokens;
CREATE POLICY enrollment_tokens_select_auth ON public.enrollment_tokens FOR SELECT TO authenticated USING ((SELECT public.can_use_assets()));
DROP POLICY IF EXISTS agents_select_auth ON public.agents;
CREATE POLICY agents_select_auth ON public.agents FOR SELECT TO authenticated USING ((SELECT public.can_use_assets()));
DROP POLICY IF EXISTS installed_software_select_auth ON public.installed_software;
CREATE POLICY installed_software_select_auth ON public.installed_software FOR SELECT TO authenticated USING ((SELECT public.can_use_assets()));
DROP POLICY IF EXISTS hotfixes_select_auth ON public.hotfixes;
CREATE POLICY hotfixes_select_auth ON public.hotfixes FOR SELECT TO authenticated USING ((SELECT public.can_use_assets()));
DROP POLICY IF EXISTS audit_log_select_auth ON public.audit_log;
CREATE POLICY audit_log_select_auth ON public.audit_log FOR SELECT TO authenticated USING ((SELECT public.can_use_assets()));
DROP POLICY IF EXISTS asset_vuln_results_select_auth ON public.asset_vuln_results;
CREATE POLICY asset_vuln_results_select_auth ON public.asset_vuln_results FOR SELECT TO authenticated USING ((SELECT public.can_use_assets()));
DROP POLICY IF EXISTS asset_software_scan_select_auth ON public.asset_software_scan;
CREATE POLICY asset_software_scan_select_auth ON public.asset_software_scan FOR SELECT TO authenticated USING ((SELECT public.can_use_assets()));

-- Functions that change something: same as before, with the check first
CREATE OR REPLACE FUNCTION public.create_client(p_name text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_name text := btrim(coalesce(p_name, '')); v_id uuid;
BEGIN
  PERFORM public.vx_require_assets();
  IF length(v_name) = 0 OR length(v_name) > 200 THEN RAISE EXCEPTION 'invalid client name'; END IF;
  INSERT INTO tenants (name) VALUES (v_name) RETURNING id INTO v_id;
  INSERT INTO audit_log (tenant_id, actor, action, target_id, details)
    VALUES (v_id, coalesce(auth.jwt() ->> 'email', 'unknown'), 'client.create', v_id::text, jsonb_build_object('name', v_name));
  RETURN jsonb_build_object('id', v_id, 'name', v_name);
END $$;

CREATE OR REPLACE FUNCTION public.create_enrollment_token(p_tenant_id uuid, p_label text, p_expires_at timestamp with time zone, p_max_uses integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v_free integer; v_token text; v_id uuid; v_actor text := coalesce(auth.jwt() ->> 'email', 'unknown');
BEGIN
  PERFORM public.vx_require_assets();
  IF NOT EXISTS (SELECT 1 FROM tenants WHERE id = p_tenant_id) THEN RAISE EXCEPTION 'unknown client'; END IF;
  IF p_max_uses IS NOT NULL AND p_max_uses <= 0 THEN RAISE EXCEPTION 'max uses must be positive'; END IF;
  -- max uses cannot exceed the PCs the plan still allows (at least 1, so registered PCs can be re-installed)
  v_free := greatest(public.plan_asset_limit((SELECT plan FROM tenants WHERE id = p_tenant_id))
                     - (SELECT count(*) FROM agents WHERE tenant_id = p_tenant_id AND status = 'active'), 1);
  IF p_max_uses IS NOT NULL AND p_max_uses > v_free THEN
    RAISE EXCEPTION 'max uses cannot be more than %: the % plan allows % more PC(s)',
      v_free, initcap((SELECT plan FROM tenants WHERE id = p_tenant_id)), v_free;
  END IF;
  v_token := 'vx_enr_' || replace(replace(replace(encode(extensions.gen_random_bytes(32), 'base64'), '+', '-'), '/', '_'), '=', '');
  INSERT INTO enrollment_tokens (tenant_id, label, token_hash, token_prefix, created_by, expires_at, max_uses)
    VALUES (p_tenant_id, left(p_label, 200), encode(sha256(convert_to(v_token, 'UTF8')), 'hex'),
            left(v_token, 10), v_actor, p_expires_at, p_max_uses)
    RETURNING id INTO v_id;
  INSERT INTO audit_log (tenant_id, actor, action, target_id, details)
    VALUES (p_tenant_id, v_actor, 'token.create', v_id::text,
            jsonb_build_object('label', left(p_label, 200), 'expires_at', p_expires_at, 'max_uses', p_max_uses));
  RETURN jsonb_build_object('id', v_id, 'token', v_token, 'token_prefix', left(v_token, 10));
END $function$;

CREATE OR REPLACE FUNCTION public.revoke_enrollment_token(p_id uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_tenant uuid;
BEGIN
  PERFORM public.vx_require_assets();
  UPDATE enrollment_tokens SET revoked_at = now() WHERE id = p_id AND revoked_at IS NULL RETURNING tenant_id INTO v_tenant;
  IF v_tenant IS NOT NULL THEN
    INSERT INTO audit_log (tenant_id, actor, action, target_id)
      VALUES (v_tenant, coalesce(auth.jwt() ->> 'email', 'unknown'), 'token.revoke', p_id::text);
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.request_inventory(p_agent_id text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_tenant uuid;
BEGIN
  PERFORM public.vx_require_assets();
  UPDATE agents SET inventory_requested = true WHERE id = p_agent_id AND status = 'active' RETURNING tenant_id INTO v_tenant;
  IF v_tenant IS NOT NULL THEN
    INSERT INTO audit_log (tenant_id, actor, action, target_id)
      VALUES (v_tenant, coalesce(auth.jwt() ->> 'email', 'unknown'), 'agent.request_inventory', p_agent_id);
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.retire_agent(p_agent_id text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_tenant uuid;
BEGIN
  PERFORM public.vx_require_assets();
  UPDATE agents SET status = 'retired', inventory_requested = false
    WHERE id = p_agent_id AND status <> 'retired' RETURNING tenant_id INTO v_tenant;
  IF v_tenant IS NOT NULL THEN
    INSERT INTO audit_log (tenant_id, actor, action, target_id)
      VALUES (v_tenant, coalesce(auth.jwt() ->> 'email', 'unknown'), 'agent.retire', p_agent_id);
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.delete_agent(p_agent_id text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_tenant uuid; v_host text; v_status text; v_machine text;
BEGIN
  PERFORM public.vx_require_assets();
  SELECT tenant_id, hostname, status, machine_id INTO v_tenant, v_host, v_status, v_machine
    FROM agents WHERE id = p_agent_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'agent not found'; END IF;
  IF v_status NOT IN ('retired', 'moved') THEN
    RAISE EXCEPTION 'only retired or moved agents can be deleted (retire it first)';
  END IF;
  DELETE FROM agents WHERE id = p_agent_id;
  INSERT INTO audit_log (tenant_id, actor, action, target_id, details)
    VALUES (v_tenant, coalesce(auth.jwt() ->> 'email', 'unknown'), 'agent.delete', p_agent_id,
            jsonb_build_object('hostname', v_host, 'machineId', v_machine, 'previousStatus', v_status));
END $$;

-- Functions that read: no rows without access
CREATE OR REPLACE FUNCTION public.get_asset_detail(p_agent_id text) RETURNS jsonb
LANGUAGE sql SECURITY DEFINER STABLE SET search_path = public AS $$
  SELECT jsonb_build_object(
    'agent', to_jsonb(a) - 'secret_hash',
    'tenant_name', t.name,
    'snapshot_collected_at', s.collected_at,
    'snapshot_received_at', s.received_at,
    'snapshot', CASE WHEN s.payload IS NULL THEN NULL ELSE (s.payload - 'software' - 'hotfixes') END
  )
  FROM agents a
  JOIN tenants t ON t.id = a.tenant_id
  LEFT JOIN LATERAL (
    SELECT collected_at, received_at, payload FROM inventory_snapshots
    WHERE agent_id = a.id ORDER BY received_at DESC LIMIT 1
  ) s ON true
  WHERE a.id = p_agent_id AND public.can_use_assets()
$$;

CREATE OR REPLACE FUNCTION public.search_software(p_tenant_id uuid, p_name_like text, p_version_like text)
RETURNS TABLE (agent_id text, hostname text, tenant_id uuid, tenant_name text, name text, version text,
               publisher text, last_seen_at timestamptz)
LANGUAGE sql SECURITY DEFINER STABLE SET search_path = public AS $$
  SELECT s.agent_id, a.hostname, s.tenant_id, t.name, s.name, s.version, s.publisher, a.last_seen_at
  FROM installed_software s
  JOIN agents a ON a.id = s.agent_id
  JOIN tenants t ON t.id = s.tenant_id
  WHERE public.can_use_assets() AND (p_tenant_id IS NULL OR s.tenant_id = p_tenant_id)
    AND a.status = 'active'
    AND (coalesce(p_name_like, '') = '' OR s.name ILIKE '%' || p_name_like || '%')
    AND (coalesce(p_version_like, '') = '' OR s.version ILIKE '%' || p_version_like || '%')
  ORDER BY s.name, s.version, a.hostname
  LIMIT 1000
$$;

CREATE OR REPLACE FUNCTION public.asset_counts()
RETURNS TABLE (agent_id text, software_count bigint, vuln_count bigint)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT a.id,
         (SELECT count(*) FROM installed_software s WHERE s.agent_id = a.id),
         (SELECT coalesce(sum(c.cve_count), 0)::bigint FROM asset_software_scan c WHERE c.agent_id = a.id)
  FROM agents a
  WHERE public.can_use_assets()
$$;

CREATE OR REPLACE FUNCTION public.list_agent_logs(p_limit integer DEFAULT 500)
RETURNS TABLE (id bigint, at timestamptz, client text, actor text, action text, target_id text, details jsonb)
LANGUAGE sql SECURITY DEFINER STABLE SET search_path = public AS $$
  SELECT l.id, l.at, t.name, l.actor, l.action, l.target_id, l.details
  FROM audit_log l LEFT JOIN tenants t ON t.id = l.tenant_id
  WHERE public.can_use_assets()
  ORDER BY l.at DESC
  LIMIT least(greatest(coalesce(p_limit, 500), 1), 2000);
$$;

CREATE OR REPLACE FUNCTION public.enrollment_token_usage(p_tenant_id uuid)
 RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT coalesce(jsonb_object_agg(token_id, pcs), '{}'::jsonb) FROM (
    SELECT t.id::text AS token_id,
           jsonb_agg(jsonb_build_object('hostname', l.details ->> 'hostname', 'at', l.at) ORDER BY l.at DESC) AS pcs
    FROM enrollment_tokens t
    JOIN audit_log l ON l.action = 'agent.enroll' AND l.details ->> 'token_id' = t.id::text
    WHERE t.tenant_id = p_tenant_id AND public.can_use_assets()
    GROUP BY t.id) x
$$;

CREATE OR REPLACE FUNCTION public.tenant_plan_usage()
 RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT coalesce(jsonb_agg(plan_entitlements(t.plan) || jsonb_build_object('tenant_id', t.id, 'tenant_name', t.name,
           'assets_used', (SELECT count(*) FROM agents a WHERE a.tenant_id = t.id AND a.status = 'active')) ORDER BY t.name), '[]'::jsonb)
  FROM tenants t
  WHERE public.can_use_assets()
$$;

CREATE OR REPLACE FUNCTION public.profile_plan_usage() RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $function$
  WITH p AS (SELECT coalesce((SELECT plan FROM user_plans WHERE user_id = auth.uid()), 'free') AS plan)
  SELECT jsonb_build_object('plan', p.plan, 'name', initcap(p.plan),
    'tenant_name', coalesce(auth.jwt() ->> 'email', 'Your account'),
    'asset_limit', plan_asset_limit(p.plan),
    'assets_used', (SELECT count(*) FROM agents WHERE status = 'active' AND public.can_use_assets())) FROM p
$function$;
