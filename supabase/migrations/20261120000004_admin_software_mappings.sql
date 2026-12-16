-- Admin view/edit of asset software -> NVD CPE mappings (cpe_resolution + asset_software_aliases).
-- All functions require is_admin(); every change is written to audit_log.

CREATE OR REPLACE FUNCTION public.admin_list_software_mappings()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  IF NOT public.is_admin() THEN RAISE EXCEPTION 'admin only' USING ERRCODE = '42501'; END IF;
  RETURN jsonb_build_object(
    'resolutions', coalesce((SELECT jsonb_agg(to_jsonb(r) ORDER BY r.raw_name_sample) FROM cpe_resolution r), '[]'::jsonb),
    'aliases',     coalesce((SELECT jsonb_agg(to_jsonb(a) ORDER BY a.name_pattern) FROM asset_software_aliases a), '[]'::jsonb),
    'queued',      (SELECT count(*) FROM cpe_lookup_queue));
END $function$;

CREATE OR REPLACE FUNCTION public.admin_set_software_mapping(p_norm_key text, p_vendor text, p_product text, p_status text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v_old jsonb;
BEGIN
  IF NOT public.is_admin() THEN RAISE EXCEPTION 'admin only' USING ERRCODE = '42501'; END IF;
  IF p_status NOT IN ('resolved', 'unmatched') THEN RAISE EXCEPTION 'status must be resolved or unmatched'; END IF;
  IF p_status = 'resolved' AND (coalesce(p_vendor, '') !~ '^[a-z0-9._+~!\\-]{1,100}$' OR coalesce(p_product, '') !~ '^[a-z0-9._+~!\\-]{1,150}$') THEN
    RAISE EXCEPTION 'vendor/product must be lowercase NVD CPE names (letters, digits, . _ - + ~ !)';
  END IF;
  SELECT to_jsonb(r) INTO v_old FROM cpe_resolution r WHERE norm_key = p_norm_key;
  IF v_old IS NULL THEN RAISE EXCEPTION 'unknown mapping'; END IF;
  UPDATE cpe_resolution SET
    cpe_vendor  = CASE WHEN p_status = 'resolved' THEN p_vendor END,
    cpe_product = CASE WHEN p_status = 'resolved' THEN p_product END,
    status = p_status, source = 'manual', confidence = 1, retry_after = NULL, resolved_at = now()
  WHERE norm_key = p_norm_key;
  INSERT INTO audit_log (actor, action, target_id, details)
  VALUES (coalesce(auth.jwt() ->> 'email', auth.uid()::text), 'asset_mapping_set', p_norm_key,
          jsonb_build_object('old', v_old, 'vendor', p_vendor, 'product', p_product, 'status', p_status));
END $function$;

-- forget a mapping so the worker looks it up again on the next scan (manual or NVD)
CREATE OR REPLACE FUNCTION public.admin_reset_software_mapping(p_norm_key text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v_old jsonb;
BEGIN
  IF NOT public.is_admin() THEN RAISE EXCEPTION 'admin only' USING ERRCODE = '42501'; END IF;
  DELETE FROM cpe_resolution WHERE norm_key = p_norm_key RETURNING to_jsonb(cpe_resolution) INTO v_old;
  INSERT INTO audit_log (actor, action, target_id, details)
  VALUES (coalesce(auth.jwt() ->> 'email', auth.uid()::text), 'asset_mapping_reset', p_norm_key, jsonb_build_object('old', v_old));
END $function$;

CREATE OR REPLACE FUNCTION public.admin_save_software_alias(p_id bigint, p_pattern text, p_vendor text, p_product text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  IF NOT public.is_admin() THEN RAISE EXCEPTION 'admin only' USING ERRCODE = '42501'; END IF;
  IF coalesce(p_pattern, '') = '' OR length(p_pattern) > 200 THEN RAISE EXCEPTION 'pattern required (max 200 chars)'; END IF;
  BEGIN PERFORM 'x' ~* p_pattern; EXCEPTION WHEN others THEN RAISE EXCEPTION 'invalid regular expression'; END;
  IF coalesce(p_vendor, '') !~ '^[a-z0-9._+~!\\-]{1,100}$' OR coalesce(p_product, '') !~ '^[a-z0-9._+~!\\-]{1,150}$' THEN
    RAISE EXCEPTION 'vendor/product must be lowercase NVD CPE names (letters, digits, . _ - + ~ ! \)';
  END IF;
  IF p_id IS NULL THEN
    INSERT INTO asset_software_aliases (name_pattern, vendor, product) VALUES (p_pattern, p_vendor, p_product);
  ELSE
    UPDATE asset_software_aliases SET name_pattern = p_pattern, vendor = p_vendor, product = p_product WHERE id = p_id;
  END IF;
  INSERT INTO audit_log (actor, action, target_id, details)
  VALUES (coalesce(auth.jwt() ->> 'email', auth.uid()::text), 'asset_alias_save', coalesce(p_id::text, 'new'),
          jsonb_build_object('pattern', p_pattern, 'vendor', p_vendor, 'product', p_product));
END $function$;

CREATE OR REPLACE FUNCTION public.admin_delete_software_alias(p_id bigint)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v_old jsonb;
BEGIN
  IF NOT public.is_admin() THEN RAISE EXCEPTION 'admin only' USING ERRCODE = '42501'; END IF;
  DELETE FROM asset_software_aliases WHERE id = p_id RETURNING to_jsonb(asset_software_aliases) INTO v_old;
  INSERT INTO audit_log (actor, action, target_id, details)
  VALUES (coalesce(auth.jwt() ->> 'email', auth.uid()::text), 'asset_alias_delete', p_id::text, jsonb_build_object('old', v_old));
END $function$;

REVOKE ALL ON FUNCTION public.admin_list_software_mappings() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.admin_set_software_mapping(text, text, text, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.admin_reset_software_mapping(text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.admin_save_software_alias(bigint, text, text, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.admin_delete_software_alias(bigint) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_list_software_mappings() TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_set_software_mapping(text, text, text, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_reset_software_mapping(text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_save_software_alias(bigint, text, text, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_delete_software_alias(bigint) TO authenticated;
