-- "What's new" for the Update available badge, and which PCs enrolled with each enrollment token.

-- Release list for every signed-in user: version, date, size, notes only (no storage path / checksum).
CREATE OR REPLACE FUNCTION public.agent_release_notes()
 RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT coalesce(jsonb_agg(jsonb_build_object('version', version, 'notes', notes, 'created_at', created_at, 'size_bytes', size_bytes)
                            ORDER BY vx_version_num(version) DESC), '[]'::jsonb)
  FROM agent_releases
$$;
REVOKE ALL ON FUNCTION public.agent_release_notes() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.agent_release_notes() TO authenticated;

-- PCs that enrolled with each token of a client (from the agent.enroll audit entries).
-- Tokens and agents are already readable by every signed-in user, so this exposes nothing new.
CREATE OR REPLACE FUNCTION public.enrollment_token_usage(p_tenant_id uuid)
 RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT coalesce(jsonb_object_agg(token_id, pcs), '{}'::jsonb) FROM (
    SELECT t.id::text AS token_id,
           jsonb_agg(jsonb_build_object('hostname', l.details ->> 'hostname', 'at', l.at) ORDER BY l.at DESC) AS pcs
    FROM enrollment_tokens t
    JOIN audit_log l ON l.action = 'agent.enroll' AND l.details ->> 'token_id' = t.id::text
    WHERE t.tenant_id = p_tenant_id
    GROUP BY t.id) x
$$;
REVOKE ALL ON FUNCTION public.enrollment_token_usage(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.enrollment_token_usage(uuid) TO authenticated;

-- user-facing notes for the releases published so far
UPDATE public.agent_releases SET notes = 'Updates can now be installed remotely. Cleaner network list: driver/filter entries and self-assigned (169.254.x.x, fe80::) addresses are no longer reported.'
 WHERE version = '1.0.2';
UPDATE public.agent_releases SET notes = 'Maintenance release. Same features as 1.0.2.'
 WHERE version = '1.0.3';
