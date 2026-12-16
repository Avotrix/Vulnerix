-- Agent self-update: signed releases, per-agent target version / auto-update, status reporting.

CREATE OR REPLACE FUNCTION public.vx_version_num(v text)
 RETURNS integer[] LANGUAGE sql IMMUTABLE AS $$
  SELECT coalesce(array_agg(least(coalesce(nullif(regexp_replace(x, '\D', '', 'g'), ''), '0')::bigint, 2147483647)::int ORDER BY o), '{}')
  FROM unnest(string_to_array(coalesce(v, ''), '.')) WITH ORDINALITY AS t(x, o)
$$;

CREATE TABLE IF NOT EXISTS public.agent_releases (
  version      text PRIMARY KEY CHECK (version ~ '^[0-9]+\.[0-9]+\.[0-9]+$'),
  storage_path text NOT NULL,
  sha256       text NOT NULL CHECK (sha256 ~ '^[0-9a-f]{64}$'),
  signature    text NOT NULL,
  size_bytes   bigint,
  notes        text,
  created_at   timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.agent_releases ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.agent_releases FROM anon, authenticated;

ALTER TABLE public.agents ADD COLUMN IF NOT EXISTS update_target_version text;
ALTER TABLE public.agents ADD COLUMN IF NOT EXISTS auto_update boolean NOT NULL DEFAULT false;
ALTER TABLE public.agents ADD COLUMN IF NOT EXISTS update_status text;
ALTER TABLE public.agents ADD COLUMN IF NOT EXISTS update_message text;
ALTER TABLE public.agents ADD COLUMN IF NOT EXISTS update_status_at timestamptz;

-- latest released version, readable by any signed-in user (for "Update available" badges)
CREATE OR REPLACE FUNCTION public.agent_latest_version()
 RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT version FROM agent_releases ORDER BY vx_version_num(version) DESC LIMIT 1
$$;
REVOKE ALL ON FUNCTION public.agent_latest_version() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.agent_latest_version() TO authenticated;

-- called by agent-api on every heartbeat (service role only)
CREATE OR REPLACE FUNCTION public.agent_update_offer(p_agent_id text, p_reported_version text)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE a agents; tgt text; r agent_releases;
BEGIN
  SELECT * INTO a FROM agents WHERE id = p_agent_id;
  IF NOT FOUND THEN RETURN NULL; END IF;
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
END $$;

-- agent-api: which storage object to stream for a version (only one offered to this agent)
CREATE OR REPLACE FUNCTION public.agent_update_path(p_agent_id text, p_reported_version text, p_version text)
 RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE o jsonb;
BEGIN
  o := agent_update_offer(p_agent_id, p_reported_version);
  IF o IS NULL OR o ->> 'version' IS DISTINCT FROM p_version THEN RETURN NULL; END IF;
  RETURN (SELECT storage_path FROM agent_releases WHERE version = p_version);
END $$;

CREATE OR REPLACE FUNCTION public.agent_update_report(p_agent_id text, p_version text, p_status text, p_message text)
 RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path TO 'public' AS $$
  UPDATE agents SET update_status = p_status, update_message = left(coalesce(p_version, '') || coalesce(': ' || p_message, ''), 500),
         update_status_at = now()
  WHERE id = p_agent_id AND p_status IN ('downloading', 'installing', 'failed')
$$;
REVOKE ALL ON FUNCTION public.agent_update_offer(text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.agent_update_path(text, text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.agent_update_report(text, text, text, text) FROM PUBLIC, anon, authenticated;

-- ── admin ──────────────────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.admin_list_agent_releases()
 RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
BEGIN
  IF NOT public.is_admin() THEN RAISE EXCEPTION 'admin only' USING ERRCODE = '42501'; END IF;
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('version', version, 'size_bytes', size_bytes, 'notes', notes,
            'created_at', created_at, 'sha256', sha256) ORDER BY vx_version_num(version) DESC) FROM agent_releases), '[]'::jsonb);
END $$;

CREATE OR REPLACE FUNCTION public.admin_request_agent_update(p_agent_ids text[], p_version text)
 RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE n integer;
BEGIN
  IF NOT public.is_admin() THEN RAISE EXCEPTION 'admin only' USING ERRCODE = '42501'; END IF;
  IF NOT EXISTS (SELECT 1 FROM agent_releases WHERE version = p_version) THEN RAISE EXCEPTION 'unknown release %', p_version; END IF;
  UPDATE agents SET update_target_version = p_version, update_status = 'pending',
         update_message = 'Requested ' || p_version, update_status_at = now()
  WHERE id = ANY (p_agent_ids) AND status = 'active' AND vx_version_num(agent_version) < vx_version_num(p_version)
    AND vx_version_num(agent_version) >= ARRAY[1, 0, 2];   -- self-update exists from 1.0.2
  GET DIAGNOSTICS n = ROW_COUNT;
  INSERT INTO audit_log (actor, action, target_id, details)
  VALUES (coalesce(auth.jwt() ->> 'email', auth.uid()::text), 'agent_update_requested', p_version,
          jsonb_build_object('agents', p_agent_ids, 'version', p_version, 'queued', n));
  RETURN n;
END $$;

CREATE OR REPLACE FUNCTION public.admin_cancel_agent_update(p_agent_ids text[])
 RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE n integer;
BEGIN
  IF NOT public.is_admin() THEN RAISE EXCEPTION 'admin only' USING ERRCODE = '42501'; END IF;
  UPDATE agents SET update_target_version = NULL, auto_update = false, update_status = 'cancelled',
         update_message = 'Cancelled by admin', update_status_at = now()
  WHERE id = ANY (p_agent_ids) AND (update_target_version IS NOT NULL OR auto_update OR update_status IN ('pending', 'failed'));
  GET DIAGNOSTICS n = ROW_COUNT;
  INSERT INTO audit_log (actor, action, target_id, details)
  VALUES (coalesce(auth.jwt() ->> 'email', auth.uid()::text), 'agent_update_cancelled', NULL, jsonb_build_object('agents', p_agent_ids, 'count', n));
  RETURN n;
END $$;

CREATE OR REPLACE FUNCTION public.admin_set_agent_auto_update(p_agent_ids text[], p_enabled boolean)
 RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE n integer;
BEGIN
  IF NOT public.is_admin() THEN RAISE EXCEPTION 'admin only' USING ERRCODE = '42501'; END IF;
  UPDATE agents SET auto_update = p_enabled WHERE id = ANY (p_agent_ids) AND status = 'active';
  GET DIAGNOSTICS n = ROW_COUNT;
  INSERT INTO audit_log (actor, action, target_id, details)
  VALUES (coalesce(auth.jwt() ->> 'email', auth.uid()::text), CASE WHEN p_enabled THEN 'agent_auto_update_on' ELSE 'agent_auto_update_off' END,
          NULL, jsonb_build_object('agents', p_agent_ids, 'count', n));
  RETURN n;
END $$;

REVOKE ALL ON FUNCTION public.admin_list_agent_releases() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.admin_request_agent_update(text[], text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.admin_cancel_agent_update(text[]) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.admin_set_agent_auto_update(text[], boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_list_agent_releases() TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_request_agent_update(text[], text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_cancel_agent_update(text[]) TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_set_agent_auto_update(text[], boolean) TO authenticated;
