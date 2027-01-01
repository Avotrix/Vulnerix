-- Tells admins when the NVD or CERT-In download fails, is incomplete or does not run.
-- daily_nvd_extract.py and daily_cert_extract.py write the result of every run (download_status.py).
-- Shown to admins in the web app; send-notifications mails them. Adds new objects only.

CREATE TABLE IF NOT EXISTS public.download_status (
  source         text PRIMARY KEY CHECK (source IN ('nvd', 'cert_in')),
  finished_at    timestamptz,                          -- last run, good or bad
  ok_at          timestamptz,                          -- last complete download
  problem        text,                                 -- what went wrong in the last run; NULL = complete
  problem_since  timestamptz,
  alerted_at     timestamptz,                          -- last mail about the current problem
  watched_since  timestamptz NOT NULL DEFAULT now()    -- upgrade, or last change of the schedule
);
INSERT INTO public.download_status (source) VALUES ('nvd'), ('cert_in') ON CONFLICT (source) DO NOTHING;

ALTER TABLE public.download_status ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.download_status FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.download_status TO authenticated;
GRANT ALL ON public.download_status TO service_role;
DROP POLICY IF EXISTS download_status_select_admin ON public.download_status;
CREATE POLICY download_status_select_admin ON public.download_status FOR SELECT TO authenticated USING (public.is_admin());
-- Writes: download_status.py (database owner) and the functions below.

-- state: ok, failed (the last run failed or was incomplete), overdue (no run finished in time), off (by an admin).
-- Overdue means about two missed runs, so a slow run or a short power cut is not reported.
CREATE OR REPLACE FUNCTION public.download_health()
RETURNS TABLE (source text, state text, problem text, ok_at timestamptz, finished_at timestamptz)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = public AS $$
  WITH cfg AS (SELECT (SELECT settings FROM admin_settings LIMIT 1) AS s),
  d AS (
    SELECT t.*,
           coalesce(CASE t.source WHEN 'nvd' THEN s ->> 'cveSourceEnabled' ELSE s ->> 'certInSourceEnabled' END, 'true') AS enabled,
           coalesce(CASE t.source WHEN 'nvd' THEN s ->> 'nvdFetchFrequency' ELSE s ->> 'certInFetchFrequency' END, 'daily') AS frequency
      FROM download_status t, cfg
  )
  SELECT d.source,
         CASE WHEN d.enabled <> 'true' THEN 'off'
              WHEN d.problem IS NOT NULL THEN 'failed'
              WHEN greatest(d.finished_at, d.watched_since) < now() -
                   CASE d.frequency WHEN '6h' THEN interval '13 hours' WHEN '12h' THEN interval '25 hours'
                                    WHEN 'weekly' THEN interval '8 days' ELSE interval '49 hours' END THEN 'overdue'
              ELSE 'ok' END,
         d.problem, d.ok_at, d.finished_at
    FROM d ORDER BY d.source DESC
$$;

-- Hands the scheduler the problems to mail about: once when a problem starts, then weekly while it lasts.
CREATE OR REPLACE FUNCTION public.claim_download_alerts()
RETURNS TABLE (source text, state text, problem text, ok_at timestamptz, finished_at timestamptz, recipients text[])
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_to text[] := (SELECT array_agg(DISTINCT u.email::text) FROM user_roles r JOIN auth.users u ON u.id = r.user_id
                   WHERE r.role = 'admin' AND u.email IS NOT NULL);
BEGIN
  IF v_to IS NULL THEN RETURN; END IF;
  RETURN QUERY
    WITH bad AS (SELECT h.* FROM download_health() h WHERE h.state IN ('failed', 'overdue')),
    claimed AS (
      UPDATE download_status t SET alerted_at = now() FROM bad
       WHERE t.source = bad.source AND (t.alerted_at IS NULL OR t.alerted_at < now() - interval '7 days')
      RETURNING t.source
    )
    SELECT bad.*, v_to FROM bad JOIN claimed USING (source) ORDER BY bad.source DESC;
END $$;

-- A new schedule gets its full time before a download counts as overdue.
CREATE OR REPLACE FUNCTION public.vx_download_schedule_changed() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  UPDATE download_status t
     SET watched_since = now(), alerted_at = CASE WHEN t.problem IS NOT NULL THEN t.alerted_at END
   WHERE EXISTS (
     SELECT 1 FROM unnest(CASE t.source
         WHEN 'nvd' THEN ARRAY['cveSourceEnabled', 'nvdFetchFrequency', 'nvdFetchTime', 'nvdFetchDay']
         ELSE ARRAY['certInSourceEnabled', 'certInFetchFrequency', 'certInFetchTime', 'certInFetchDay'] END) k
      WHERE OLD.settings ->> k IS DISTINCT FROM NEW.settings ->> k);
  RETURN NULL;
END $$;
DROP TRIGGER IF EXISTS vx_download_schedule_changed_trg ON public.admin_settings;
CREATE TRIGGER vx_download_schedule_changed_trg AFTER UPDATE ON public.admin_settings
  FOR EACH ROW EXECUTE FUNCTION public.vx_download_schedule_changed();

REVOKE ALL ON FUNCTION public.download_health(), public.claim_download_alerts(), public.vx_download_schedule_changed() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.download_health() TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.claim_download_alerts() TO service_role;
