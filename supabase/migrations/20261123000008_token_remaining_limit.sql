-- token max uses = PCs still free on the plan; plan name and client name returned separately
CREATE OR REPLACE FUNCTION public.tenant_plan_usage()
 RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT coalesce(jsonb_agg(plan_entitlements(t.plan) || jsonb_build_object('tenant_id', t.id, 'tenant_name', t.name,
           'assets_used', (SELECT count(*) FROM agents a WHERE a.tenant_id = t.id AND a.status = 'active')) ORDER BY t.name), '[]'::jsonb)
  FROM tenants t
$$;
CREATE OR REPLACE FUNCTION public.my_entitlements()
 RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT coalesce(
    (SELECT plan_entitlements(t.plan) || jsonb_build_object('tenant_id', t.id, 'tenant_name', t.name)
       FROM user_settings s JOIN tenants t ON lower(t.name) = lower(s.org_name)
      WHERE s.email_id = auth.jwt() ->> 'email' LIMIT 1),
    plan_entitlements('free') || jsonb_build_object('tenant_id', null, 'tenant_name', null))
$$;
CREATE OR REPLACE FUNCTION public.create_enrollment_token(p_tenant_id uuid, p_label text, p_expires_at timestamp with time zone, p_max_uses integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v_free integer; v_token text; v_id uuid; v_actor text := coalesce(auth.jwt() ->> 'email', 'unknown');
BEGIN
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
NOTIFY pgrst, 'reload schema';
