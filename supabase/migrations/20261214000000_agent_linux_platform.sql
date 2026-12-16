-- Linux as a third agent platform. Linux has one binary per CPU type (amd64, arm64): agent_releases keeps
-- the amd64 values (so existing functions keep working) and agent_release_files holds every arch.
BEGIN;

ALTER TABLE public.agent_releases DROP CONSTRAINT IF EXISTS agent_releases_platform_check;
ALTER TABLE public.agent_releases ADD CONSTRAINT agent_releases_platform_check CHECK (platform IN ('windows', 'macos', 'linux'));

CREATE TABLE IF NOT EXISTS public.agent_release_files (
  platform text NOT NULL,
  version text NOT NULL,
  arch text NOT NULL CHECK (arch IN ('amd64', 'arm64')),
  storage_path text NOT NULL,
  sha256 text NOT NULL CHECK (sha256 ~ '^[0-9a-f]{64}$'),
  signature text NOT NULL,
  size_bytes bigint,
  PRIMARY KEY (platform, version, arch),
  FOREIGN KEY (platform, version) REFERENCES public.agent_releases (platform, version) ON DELETE CASCADE
);
ALTER TABLE public.agent_release_files ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.agent_release_files FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.agent_release_files TO service_role;

CREATE OR REPLACE FUNCTION public.vx_agent_platform(p_os_name text)
RETURNS text LANGUAGE sql IMMUTABLE SET search_path TO 'public' AS $$
  SELECT CASE
    WHEN p_os_name ILIKE 'macOS%' OR p_os_name ILIKE 'Mac OS%' THEN 'macos'
    WHEN p_os_name ~* '(linux|ubuntu|debian|red ?hat|rhel|rocky|alma|centos|fedora|suse|amazon)' THEN 'linux'
    ELSE 'windows' END
$$;

CREATE OR REPLACE FUNCTION public.vx_self_update_min(p_platform text)
RETURNS integer[] LANGUAGE sql IMMUTABLE SET search_path TO 'public' AS $$
  SELECT CASE WHEN p_platform IN ('macos', 'linux') THEN ARRAY[1, 0, 0] ELSE ARRAY[1, 0, 2] END
$$;

-- update offer with the file of the agent's own CPU type (Linux); other platforms unchanged
CREATE OR REPLACE FUNCTION public.agent_update_offer_arch(p_agent_id text, p_reported_version text, p_arch text)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE o jsonb; f agent_release_files; plat text;
BEGIN
  o := agent_update_offer(p_agent_id, p_reported_version);
  IF o IS NULL THEN RETURN NULL; END IF;
  SELECT vx_agent_platform(os_name) INTO plat FROM agents WHERE id = p_agent_id;
  IF plat <> 'linux' THEN RETURN o; END IF;
  SELECT * INTO f FROM agent_release_files WHERE platform = plat AND version = o ->> 'version' AND arch = coalesce(p_arch, 'amd64');
  IF NOT FOUND THEN RETURN NULL; END IF;
  RETURN jsonb_build_object('version', f.version, 'sha256', f.sha256, 'signature', f.signature, 'sizeBytes', f.size_bytes);
END $function$;

CREATE OR REPLACE FUNCTION public.agent_update_path_arch(p_agent_id text, p_reported_version text, p_version text, p_arch text)
 RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE plat text;
BEGIN
  SELECT vx_agent_platform(os_name) INTO plat FROM agents WHERE id = p_agent_id;
  IF plat <> 'linux' THEN RETURN agent_update_path(p_agent_id, p_reported_version, p_version); END IF;
  IF agent_update_path(p_agent_id, p_reported_version, p_version) IS NULL THEN RETURN NULL; END IF;
  RETURN (SELECT storage_path FROM agent_release_files WHERE platform = 'linux' AND version = p_version AND arch = coalesce(p_arch, 'amd64'));
END $function$;

-- installer download for a platform and CPU type, authorised by an enrollment token
CREATE OR REPLACE FUNCTION public.agent_installer_release_arch(p_token_hash text, p_platform text, p_arch text)
 RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE r jsonb; f agent_release_files;
BEGIN
  r := agent_installer_release(p_token_hash, p_platform);
  IF r IS NULL OR p_platform <> 'linux' THEN RETURN r; END IF;
  SELECT * INTO f FROM agent_release_files WHERE platform = 'linux' AND version = r ->> 'version' AND arch = p_arch;
  IF NOT FOUND THEN RETURN NULL; END IF;
  RETURN jsonb_build_object('version', f.version, 'sha256', f.sha256, 'signature', f.signature, 'sizeBytes', f.size_bytes, 'path', f.storage_path);
END $function$;

REVOKE ALL ON FUNCTION public.agent_update_offer_arch(text, text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.agent_update_path_arch(text, text, text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.agent_installer_release_arch(text, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.agent_update_offer_arch(text, text, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.agent_update_path_arch(text, text, text, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.agent_installer_release_arch(text, text, text) TO service_role;

COMMIT;
