-- Central plan entitlements: one place that defines what each plan allows. Everything checks it.
CREATE OR REPLACE FUNCTION public.plan_entitlements(p_plan text)
 RETURNS jsonb LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE coalesce(p_plan, 'free')
    WHEN 'advance' THEN '{"plan":"advance","name":"Advance","asset_limit":100,"report_frequency":"daily","support_hours":12,"remote_updates":true}'::jsonb
    WHEN 'basic'   THEN '{"plan":"basic","name":"Basic","asset_limit":50,"report_frequency":"weekly","support_hours":24,"remote_updates":false}'::jsonb
    ELSE                '{"plan":"free","name":"Free","asset_limit":10,"report_frequency":"monthly","support_hours":null,"remote_updates":false}'::jsonb
  END
$$;

CREATE OR REPLACE FUNCTION public.plan_asset_limit(p_plan text)
 RETURNS integer LANGUAGE sql IMMUTABLE AS $$ SELECT (public.plan_entitlements(p_plan) ->> 'asset_limit')::int $$;

CREATE OR REPLACE FUNCTION public.tenant_has_remote_updates(p_tenant_id uuid)
 RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT coalesce((plan_entitlements((SELECT plan FROM tenants WHERE id = p_tenant_id)) ->> 'remote_updates')::boolean, false)
$$;

-- per client: entitlements + current usage
CREATE OR REPLACE FUNCTION public.tenant_plan_usage()
 RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT coalesce(jsonb_agg(plan_entitlements(t.plan) || jsonb_build_object('tenant_id', t.id, 'name', t.name,
           'assets_used', (SELECT count(*) FROM agents a WHERE a.tenant_id = t.id AND a.status = 'active')) ORDER BY t.name), '[]'::jsonb)
  FROM tenants t
$$;

-- the signed-in user's plan: the client whose name matches the user's organization (Settings), else Free
CREATE OR REPLACE FUNCTION public.my_entitlements()
 RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT coalesce(
    (SELECT plan_entitlements(t.plan) || jsonb_build_object('tenant_id', t.id, 'name', t.name)
       FROM user_settings s JOIN tenants t ON lower(t.name) = lower(s.org_name)
      WHERE s.email_id = auth.jwt() ->> 'email' LIMIT 1),
    plan_entitlements('free') || jsonb_build_object('tenant_id', null, 'name', null))
$$;
REVOKE ALL ON FUNCTION public.tenant_has_remote_updates(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.my_entitlements() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.my_entitlements() TO authenticated;

CREATE OR REPLACE FUNCTION public.create_enrollment_token(p_tenant_id uuid, p_label text, p_expires_at timestamp with time zone, p_max_uses integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v_token text; v_id uuid; v_actor text := coalesce(auth.jwt() ->> 'email', 'unknown');
BEGIN
  IF NOT EXISTS (SELECT 1 FROM tenants WHERE id = p_tenant_id) THEN RAISE EXCEPTION 'unknown client'; END IF;
  IF p_max_uses IS NOT NULL AND p_max_uses <= 0 THEN RAISE EXCEPTION 'max uses must be positive'; END IF;
  IF p_max_uses IS NOT NULL AND p_max_uses > public.plan_asset_limit((SELECT plan FROM tenants WHERE id = p_tenant_id)) THEN
    RAISE EXCEPTION 'max uses cannot be more than the % plan asset limit of %',
      initcap((SELECT plan FROM tenants WHERE id = p_tenant_id)), public.plan_asset_limit((SELECT plan FROM tenants WHERE id = p_tenant_id));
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

CREATE OR REPLACE FUNCTION public.admin_request_agent_update(p_agent_ids text[], p_version text)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE n integer;
BEGIN
  IF NOT public.is_admin() THEN RAISE EXCEPTION 'admin only' USING ERRCODE = '42501'; END IF;
  IF NOT EXISTS (SELECT 1 FROM agent_releases WHERE version = p_version) THEN RAISE EXCEPTION 'unknown release %', p_version; END IF;
  UPDATE agents SET update_target_version = p_version, update_status = 'pending',
         update_message = 'Requested ' || p_version, update_status_at = now()
  WHERE id = ANY (p_agent_ids) AND status = 'active' AND vx_version_num(agent_version) < vx_version_num(p_version)
    AND vx_version_num(agent_version) >= ARRAY[1, 0, 2]
    AND public.tenant_has_remote_updates(agents.tenant_id);   -- self-update exists from 1.0.2
  GET DIAGNOSTICS n = ROW_COUNT;
  INSERT INTO audit_log (actor, action, target_id, details)
  VALUES (coalesce(auth.jwt() ->> 'email', auth.uid()::text), 'agent_update_requested', p_version,
          jsonb_build_object('agents', p_agent_ids, 'version', p_version, 'queued', n));
  RETURN n;
END $function$;

CREATE OR REPLACE FUNCTION public.admin_set_agent_auto_update(p_agent_ids text[], p_enabled boolean)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE n integer;
BEGIN
  IF NOT public.is_admin() THEN RAISE EXCEPTION 'admin only' USING ERRCODE = '42501'; END IF;
  UPDATE agents SET auto_update = p_enabled WHERE id = ANY (p_agent_ids) AND status = 'active' AND (NOT p_enabled OR public.tenant_has_remote_updates(agents.tenant_id));
  GET DIAGNOSTICS n = ROW_COUNT;
  INSERT INTO audit_log (actor, action, target_id, details)
  VALUES (coalesce(auth.jwt() ->> 'email', auth.uid()::text), CASE WHEN p_enabled THEN 'agent_auto_update_on' ELSE 'agent_auto_update_off' END,
          NULL, jsonb_build_object('agents', p_agent_ids, 'count', n));
  RETURN n;
END $function$;

CREATE OR REPLACE FUNCTION public.agent_update_offer(p_agent_id text, p_reported_version text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE a agents; tgt text; r agent_releases;
BEGIN
  SELECT * INTO a FROM agents WHERE id = p_agent_id;
  IF NOT FOUND THEN RETURN NULL; END IF;
  IF NOT public.tenant_has_remote_updates(a.tenant_id) THEN RETURN NULL; END IF;
  tgt := a.update_target_version;
  IF tgt IS NULL AND a.auto_update THEN tgt := agent_latest_version(); END IF;
  IF tgt IS NULL THEN RETURN NULL; END IF;
  IF vx_version_num(p_reported_version) >= vx_version_num(tgt) THEN
    IF a.update_target_version IS NOT NULL OR a.update_status IN ('pending', 'downloading', 'installing') THEN
      UPDATE agents SET update_target_version = NULL, update_status = 'done',
             update_message = 'Running ' || p_reported_version, update_status_at = now() WHERE id = p_agent_id;
    END IF;
    RETURN NULL;
  END IF;
  -- a failed attempt is retried by the agent after an hour; do not hammer it
  IF a.update_status = 'failed' AND a.update_status_at > now() - interval '1 hour' THEN RETURN NULL; END IF;
  SELECT * INTO r FROM agent_releases WHERE version = tgt;
  IF NOT FOUND THEN RETURN NULL; END IF;
  IF a.update_status IS NULL OR a.update_status IN ('done', 'cancelled') THEN
    UPDATE agents SET update_status = 'pending', update_message = 'Target ' || tgt, update_status_at = now() WHERE id = p_agent_id;
  END IF;
  RETURN jsonb_build_object('version', r.version, 'sha256', r.sha256, 'signature', r.signature, 'sizeBytes', r.size_bytes);
END $function$;

-- current subscription (admin decision 2026-11-23)
UPDATE public.tenants SET plan = 'basic' WHERE name = 'Avotrix' AND plan = 'free';
INSERT INTO public.audit_log (tenant_id, actor, action, target_id, details)
SELECT id, 'system', 'tenant_plan_set', id::text, '{"old":"free","new":"basic","reason":"initial plan"}'::jsonb FROM public.tenants WHERE name = 'Avotrix';
NOTIFY pgrst, 'reload schema';
