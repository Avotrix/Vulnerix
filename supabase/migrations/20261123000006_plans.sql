-- Plans per client (tenant): free / basic / advance. Asset limit enforced at enrollment.
ALTER TABLE public.tenants ADD COLUMN IF NOT EXISTS plan text NOT NULL DEFAULT 'free';
ALTER TABLE public.tenants DROP CONSTRAINT IF EXISTS tenants_plan_check;
ALTER TABLE public.tenants ADD CONSTRAINT tenants_plan_check CHECK (plan IN ('free', 'basic', 'advance'));

CREATE OR REPLACE FUNCTION public.plan_asset_limit(p_plan text)
 RETURNS integer LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE coalesce(p_plan, 'free') WHEN 'advance' THEN 100 WHEN 'basic' THEN 50 ELSE 10 END
$$;

-- plan + usage for every client (tenants and agents are already readable by signed-in users)
CREATE OR REPLACE FUNCTION public.tenant_plan_usage()
 RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT coalesce(jsonb_agg(jsonb_build_object('tenant_id', t.id, 'name', t.name, 'plan', t.plan,
           'asset_limit', plan_asset_limit(t.plan),
           'assets_used', (SELECT count(*) FROM agents a WHERE a.tenant_id = t.id AND a.status = 'active')) ORDER BY t.name), '[]'::jsonb)
  FROM tenants t
$$;
REVOKE ALL ON FUNCTION public.tenant_plan_usage() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.tenant_plan_usage() TO authenticated;

CREATE OR REPLACE FUNCTION public.admin_set_tenant_plan(p_tenant_id uuid, p_plan text)
 RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE v_old text;
BEGIN
  IF NOT public.is_admin() THEN RAISE EXCEPTION 'admin only' USING ERRCODE = '42501'; END IF;
  IF p_plan NOT IN ('free', 'basic', 'advance') THEN RAISE EXCEPTION 'unknown plan %', p_plan; END IF;
  SELECT plan INTO v_old FROM tenants WHERE id = p_tenant_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'unknown client'; END IF;
  UPDATE tenants SET plan = p_plan WHERE id = p_tenant_id;
  INSERT INTO audit_log (tenant_id, actor, action, target_id, details)
  VALUES (p_tenant_id, coalesce(auth.jwt() ->> 'email', auth.uid()::text), 'tenant_plan_set', p_tenant_id::text,
          jsonb_build_object('old', v_old, 'new', p_plan));
END $$;
REVOKE ALL ON FUNCTION public.admin_set_tenant_plan(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_set_tenant_plan(uuid, text) TO authenticated;

-- plan / contact requests reuse contact_messages
ALTER TABLE public.contact_messages ADD COLUMN IF NOT EXISTS phone text;
ALTER TABLE public.contact_messages ADD COLUMN IF NOT EXISTS organization text;
ALTER TABLE public.contact_messages ADD COLUMN IF NOT EXISTS plan_requested text;
ALTER TABLE public.contact_messages ADD COLUMN IF NOT EXISTS assets_needed integer;

CREATE OR REPLACE FUNCTION public.enroll_agent(p_token_hash text, p_machine_id text, p_hostname text, p_os_name text, p_os_version text, p_agent_version text, p_ip text, p_new_agent_id text, p_secret_hash text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  tok enrollment_tokens%ROWTYPE;
  v_agent_id text;
  v_hb integer; v_inv integer;
  v_machine text := left(btrim(coalesce(p_machine_id, '')), 128);
BEGIN
  IF v_machine = '' THEN RETURN jsonb_build_object('ok', false, 'error', 'bad_request'); END IF;
  SELECT * INTO tok FROM enrollment_tokens WHERE token_hash = p_token_hash FOR UPDATE;
  IF NOT FOUND OR tok.revoked_at IS NOT NULL
     OR (tok.expires_at IS NOT NULL AND tok.expires_at <= now())
     OR (tok.max_uses IS NOT NULL AND tok.use_count >= tok.max_uses) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_token');
  END IF;

  -- same machine under another tenant: mark old agents moved
  UPDATE agents SET status = 'moved', inventory_requested = false
    WHERE machine_id = v_machine AND tenant_id <> tok.tenant_id AND status = 'active';

  SELECT id INTO v_agent_id FROM agents WHERE tenant_id = tok.tenant_id AND machine_id = v_machine FOR UPDATE;
  IF FOUND THEN
    UPDATE agents SET secret_hash = p_secret_hash, status = 'active', hostname = left(p_hostname, 255),
        os_name = left(p_os_name, 255), os_build = left(p_os_version, 64), agent_version = left(p_agent_version, 64),
        last_ip = left(p_ip, 64), last_seen_at = now()
      WHERE id = v_agent_id
      RETURNING heartbeat_interval_s, inventory_interval_s INTO v_hb, v_inv;
  ELSE
    IF (SELECT count(*) FROM agents WHERE tenant_id = tok.tenant_id AND status = 'active')
       >= public.plan_asset_limit((SELECT plan FROM tenants WHERE id = tok.tenant_id)) THEN
      RETURN jsonb_build_object('ok', false, 'error', 'plan_limit');
    END IF;
    v_agent_id := p_new_agent_id;
    INSERT INTO agents (id, tenant_id, machine_id, hostname, secret_hash, status, agent_version, os_name, os_build, last_ip, last_seen_at)
      VALUES (v_agent_id, tok.tenant_id, v_machine, left(p_hostname, 255), p_secret_hash, 'active',
              left(p_agent_version, 64), left(p_os_name, 255), left(p_os_version, 64), left(p_ip, 64), now())
      RETURNING heartbeat_interval_s, inventory_interval_s INTO v_hb, v_inv;
  END IF;

  UPDATE enrollment_tokens SET use_count = use_count + 1 WHERE id = tok.id;
  INSERT INTO audit_log (tenant_id, actor, action, target_id, details)
    VALUES (tok.tenant_id, 'agent', 'agent.enroll', v_agent_id,
            jsonb_build_object('hostname', left(p_hostname, 255), 'token_id', tok.id, 'ip', left(p_ip, 64)));
  RETURN jsonb_build_object('ok', true, 'agent_id', v_agent_id, 'tenant_id', tok.tenant_id,
                            'heartbeat_interval_s', v_hb, 'inventory_interval_s', v_inv);
END $function$;

NOTIFY pgrst, 'reload schema';
