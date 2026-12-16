-- Agent releases per platform (windows / macos). Mac versions are numbered separately from Windows,
-- so every lookup (latest, update offer, download path, admin request) compares within one platform.
BEGIN;

ALTER TABLE public.agent_releases ADD COLUMN IF NOT EXISTS platform text NOT NULL DEFAULT 'windows';
ALTER TABLE public.agent_releases DROP CONSTRAINT IF EXISTS agent_releases_platform_check;
ALTER TABLE public.agent_releases ADD CONSTRAINT agent_releases_platform_check CHECK (platform IN ('windows', 'macos'));
ALTER TABLE public.agent_releases DROP CONSTRAINT IF EXISTS agent_releases_pkey;
ALTER TABLE public.agent_releases ADD CONSTRAINT agent_releases_pkey PRIMARY KEY (platform, version);

-- platform of an agent, from the OS it reports
CREATE OR REPLACE FUNCTION public.vx_agent_platform(p_os_name text)
RETURNS text LANGUAGE sql IMMUTABLE SET search_path TO 'public' AS $$
  SELECT CASE WHEN p_os_name ILIKE 'macOS%' OR p_os_name ILIKE 'Mac OS%' THEN 'macos' ELSE 'windows' END
$$;

-- oldest agent version per platform that can update itself
CREATE OR REPLACE FUNCTION public.vx_self_update_min(p_platform text)
RETURNS integer[] LANGUAGE sql IMMUTABLE SET search_path TO 'public' AS $$
  SELECT CASE WHEN p_platform = 'macos' THEN ARRAY[1, 0, 0] ELSE ARRAY[1, 0, 2] END
$$;

CREATE OR REPLACE FUNCTION public.agent_latest_version(p_platform text)
RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT version FROM agent_releases WHERE platform = p_platform ORDER BY vx_version_num(version) DESC LIMIT 1
$$;

CREATE OR REPLACE FUNCTION public.agent_latest_version()
RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT public.agent_latest_version('windows')
$$;

CREATE OR REPLACE FUNCTION public.agent_update_offer(p_agent_id text, p_reported_version text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE a agents; tgt text; r agent_releases; plat text;
BEGIN
  SELECT * INTO a FROM agents WHERE id = p_agent_id;
  IF NOT FOUND THEN RETURN NULL; END IF;
  IF NOT public.tenant_has_remote_updates(a.tenant_id) THEN RETURN NULL; END IF;
  plat := vx_agent_platform(a.os_name);
  tgt := a.update_target_version;
  IF tgt IS NULL AND a.auto_update THEN tgt := agent_latest_version(plat); END IF;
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
  SELECT * INTO r FROM agent_releases WHERE platform = plat AND version = tgt;
  IF NOT FOUND THEN RETURN NULL; END IF;
  IF a.update_status IS NULL OR a.update_status IN ('done', 'cancelled') THEN
    UPDATE agents SET update_status = 'pending', update_message = 'Target ' || tgt, update_status_at = now() WHERE id = p_agent_id;
  END IF;
  RETURN jsonb_build_object('version', r.version, 'sha256', r.sha256, 'signature', r.signature, 'sizeBytes', r.size_bytes);
END $function$;

CREATE OR REPLACE FUNCTION public.agent_update_path(p_agent_id text, p_reported_version text, p_version text)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE o jsonb;
BEGIN
  o := agent_update_offer(p_agent_id, p_reported_version);
  IF o IS NULL OR o ->> 'version' IS DISTINCT FROM p_version THEN RETURN NULL; END IF;
  RETURN (SELECT r.storage_path FROM agent_releases r, agents a
          WHERE a.id = p_agent_id AND r.platform = vx_agent_platform(a.os_name) AND r.version = p_version);
END $function$;

CREATE OR REPLACE FUNCTION public.admin_list_agent_releases()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  IF NOT public.is_admin() THEN RAISE EXCEPTION 'admin only' USING ERRCODE = '42501'; END IF;
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('version', version, 'platform', platform, 'size_bytes', size_bytes, 'notes', notes,
            'created_at', created_at, 'sha256', sha256) ORDER BY platform DESC, vx_version_num(version) DESC) FROM agent_releases), '[]'::jsonb);
END $function$;

CREATE OR REPLACE FUNCTION public.agent_release_notes()
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT coalesce(jsonb_agg(jsonb_build_object('version', version, 'platform', platform, 'notes', notes, 'created_at', created_at, 'size_bytes', size_bytes)
                            ORDER BY platform DESC, vx_version_num(version) DESC), '[]'::jsonb)
  FROM agent_releases
$function$;

-- p_platform picks which release p_version means; only agents of that platform are queued
DROP FUNCTION IF EXISTS public.admin_request_agent_update(text[], text);
CREATE OR REPLACE FUNCTION public.admin_request_agent_update(p_agent_ids text[], p_version text, p_platform text DEFAULT 'windows')
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE n integer;
BEGIN
  IF NOT public.is_admin() THEN RAISE EXCEPTION 'admin only' USING ERRCODE = '42501'; END IF;
  IF NOT EXISTS (SELECT 1 FROM agent_releases WHERE platform = p_platform AND version = p_version) THEN
    RAISE EXCEPTION 'unknown % release %', p_platform, p_version;
  END IF;
  UPDATE agents SET update_target_version = p_version, update_status = 'pending',
         update_message = 'Requested ' || p_version, update_status_at = now()
  WHERE id = ANY (p_agent_ids) AND status = 'active'
    AND vx_agent_platform(os_name) = p_platform
    AND vx_version_num(agent_version) < vx_version_num(p_version)
    AND vx_version_num(agent_version) >= vx_self_update_min(p_platform)
    AND public.tenant_has_remote_updates(agents.tenant_id);
  GET DIAGNOSTICS n = ROW_COUNT;
  INSERT INTO audit_log (actor, action, target_id, details)
  VALUES (coalesce(auth.jwt() ->> 'email', auth.uid()::text), 'agent_update_requested', p_version,
          jsonb_build_object('agents', p_agent_ids, 'version', p_version, 'platform', p_platform, 'queued', n));
  RETURN n;
END $function$;

-- installer download for Jamf / MDM: the newest release of a platform, authorised by an enrollment token
CREATE OR REPLACE FUNCTION public.agent_installer_release(p_token_hash text, p_platform text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE r agent_releases;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM enrollment_tokens WHERE token_hash = p_token_hash AND revoked_at IS NULL
                 AND (expires_at IS NULL OR expires_at > now())) THEN RETURN NULL; END IF;
  SELECT * INTO r FROM agent_releases WHERE platform = p_platform ORDER BY vx_version_num(version) DESC LIMIT 1;
  IF NOT FOUND THEN RETURN NULL; END IF;
  RETURN jsonb_build_object('version', r.version, 'sha256', r.sha256, 'signature', r.signature,
                            'sizeBytes', r.size_bytes, 'path', r.storage_path);
END $function$;

-- portal: newest release of a platform, used to build the Mac install zip (scripts carry sha256 + signature)
CREATE OR REPLACE FUNCTION public.agent_latest_release(p_platform text)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT jsonb_build_object('version', version, 'sha256', sha256, 'signature', signature,
                            'size_bytes', size_bytes, 'storage_path', storage_path)
  FROM agent_releases WHERE platform = p_platform AND auth.uid() IS NOT NULL
  ORDER BY vx_version_num(version) DESC LIMIT 1
$function$;
REVOKE ALL ON FUNCTION public.agent_latest_release(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.agent_latest_release(text) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.vx_agent_platform(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.vx_self_update_min(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.agent_latest_version(text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.agent_installer_release(text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.agent_installer_release(text, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.agent_latest_version(text) TO authenticated, service_role;
REVOKE ALL ON FUNCTION public.admin_request_agent_update(text[], text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_request_agent_update(text[], text, text) TO authenticated;

COMMIT;
