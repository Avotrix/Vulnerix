-- One plan per user profile (default Free). Upgrades are granted by support only (no client write access).
CREATE TABLE IF NOT EXISTS public.user_plans (
  user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  plan text NOT NULL DEFAULT 'free' CHECK (plan IN ('free','basic','advance')),
  granted_by text, granted_at timestamptz NOT NULL DEFAULT now());
ALTER TABLE public.user_plans ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS user_plans_own ON public.user_plans;
CREATE POLICY user_plans_own ON public.user_plans FOR SELECT TO authenticated USING (user_id = auth.uid());
REVOKE INSERT, UPDATE, DELETE ON public.user_plans FROM anon, authenticated;

CREATE OR REPLACE FUNCTION public.effective_asset_limit() RETURNS integer LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $function$
  SELECT coalesce(max(plan_asset_limit(plan)), 10) FROM user_plans
$function$;

CREATE OR REPLACE FUNCTION public.profile_plan_usage() RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $function$
  WITH p AS (SELECT coalesce((SELECT plan FROM user_plans WHERE user_id = auth.uid()), 'free') AS plan)
  SELECT jsonb_build_object('plan', p.plan, 'name', initcap(p.plan),
    'tenant_name', coalesce(auth.jwt() ->> 'email', 'Your account'),
    'asset_limit', plan_asset_limit(p.plan),
    'assets_used', (SELECT count(*) FROM agents WHERE status = 'active')) FROM p
$function$;
REVOKE ALL ON FUNCTION public.profile_plan_usage() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.profile_plan_usage() TO authenticated;

-- No direct plan changes from the app; Free is enforced on every client.
CREATE OR REPLACE FUNCTION public.admin_set_tenant_plan(p_tenant_id uuid, p_plan text) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$
BEGIN
  RAISE EXCEPTION 'Plan changes are not self-service. Use "Contact us about a plan".' USING ERRCODE = '42501';
END $function$;
UPDATE public.tenants SET plan = 'free' WHERE plan <> 'free';

-- Plan request: sender email comes from the signed-in user's JWT, never from the request.
CREATE OR REPLACE FUNCTION public.submit_plan_request(p_name text, p_phone text, p_organization text, p_plan text, p_assets integer, p_message text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE v_email text := auth.jwt() ->> 'email';
BEGIN
  IF auth.uid() IS NULL OR v_email IS NULL THEN RAISE EXCEPTION 'sign in required' USING ERRCODE = '42501'; END IF;
  IF p_plan NOT IN ('basic','advance','custom') THEN RAISE EXCEPTION 'invalid plan'; END IF;
  IF coalesce(btrim(p_name),'') = '' OR coalesce(btrim(p_organization),'') = '' THEN RAISE EXCEPTION 'name and organization are required'; END IF;
  IF p_assets IS NOT NULL AND (p_assets < 1 OR p_assets > 1000000) THEN RAISE EXCEPTION 'invalid number of assets'; END IF;
  INSERT INTO contact_messages (name, email, phone, organization, plan_requested, assets_needed, subject, message, user_id)
  VALUES (left(btrim(p_name),200), v_email, left(btrim(coalesce(p_phone,'')),30), left(btrim(p_organization),200), p_plan, p_assets,
          'Plan request: ' || p_plan, left(coalesce(nullif(btrim(p_message),''),'-'),4000), auth.uid());
END $function$;
REVOKE ALL ON FUNCTION public.submit_plan_request(text,text,text,text,integer,text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.submit_plan_request(text,text,text,text,integer,text) TO authenticated;
-- Enrollment: total active assets vs the profile plan limit (Free = 10).
CREATE OR REPLACE FUNCTION public.enroll_agent(p_token_hash text, p_machine_id text, p_hostname text, p_os_name text, p_os_version text, p_agent_version text, p_ip text, p_new_agent_id text, p_secret_hash text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE tok enrollment_tokens%ROWTYPE; v_agent_id text; v_hb integer; v_inv integer; v_machine text := left(btrim(coalesce(p_machine_id, '')), 128);
BEGIN
 IF v_machine = '' THEN RETURN jsonb_build_object('ok', false, 'error', 'bad_request'); END IF;
 SELECT * INTO tok FROM enrollment_tokens WHERE token_hash = p_token_hash FOR UPDATE;
 IF NOT FOUND OR tok.revoked_at IS NOT NULL OR (tok.expires_at IS NOT NULL AND tok.expires_at <= now()) OR (tok.max_uses IS NOT NULL AND tok.use_count >= tok.max_uses) THEN RETURN jsonb_build_object('ok', false, 'error', 'invalid_token'); END IF;
 UPDATE agents SET status='moved', inventory_requested=false WHERE machine_id=v_machine AND tenant_id<>tok.tenant_id AND status='active';
 SELECT id INTO v_agent_id FROM agents WHERE tenant_id=tok.tenant_id AND machine_id=v_machine FOR UPDATE;
 IF FOUND THEN
  UPDATE agents SET secret_hash=p_secret_hash,status='active',hostname=left(p_hostname,255),os_name=left(p_os_name,255),os_build=left(p_os_version,64),agent_version=left(p_agent_version,64),last_ip=left(p_ip,64),last_seen_at=now() WHERE id=v_agent_id RETURNING heartbeat_interval_s,inventory_interval_s INTO v_hb,v_inv;
 ELSE
  IF (SELECT count(*) FROM agents WHERE status='active') >= public.effective_asset_limit() THEN RETURN jsonb_build_object('ok',false,'error','plan_limit'); END IF;
  v_agent_id:=p_new_agent_id;
  INSERT INTO agents(id,tenant_id,machine_id,hostname,secret_hash,status,agent_version,os_name,os_build,last_ip,last_seen_at) VALUES(v_agent_id,tok.tenant_id,v_machine,left(p_hostname,255),p_secret_hash,'active',left(p_agent_version,64),left(p_os_name,255),left(p_os_version,64),left(p_ip,64),now()) RETURNING heartbeat_interval_s,inventory_interval_s INTO v_hb,v_inv;
 END IF;
 UPDATE enrollment_tokens SET use_count=use_count+1 WHERE id=tok.id;
 INSERT INTO audit_log(tenant_id,actor,action,target_id,details) VALUES(tok.tenant_id,'agent','agent.enroll',v_agent_id,jsonb_build_object('hostname',left(p_hostname,255),'token_id',tok.id,'ip',left(p_ip,64)));
 RETURN jsonb_build_object('ok',true,'agent_id',v_agent_id,'tenant_id',tok.tenant_id,'heartbeat_interval_s',v_hb,'inventory_interval_s',v_inv);
END $function$;
NOTIFY pgrst, 'reload schema';

