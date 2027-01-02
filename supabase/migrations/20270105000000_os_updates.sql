-- Missing Windows and macOS updates: is a PC behind on security updates of its operating system?
-- Microsoft and Apple state in every CVE which build or version fixes it ("affected" data, part of the daily NVD
-- download). The highest fixed build of a Windows or macOS version is its latest security update.
-- Filled by refresh_os_updates(), which the NVD downloads call when they finish. Adds new objects only.

-- '10.0.26100.7623' and '26100.7623' -> {26100,7623}; '26.3.1 (a)' -> {26,3,1,1}. NULL = not a version of these systems.
CREATE OR REPLACE FUNCTION public.os_update_version(p_version text) RETURNS integer[]
LANGUAGE sql IMMUTABLE SET search_path = public AS $$
  SELECT CASE
    WHEN v ~ '^(10\.0\.)?\d{5}\.\d{1,6}$' THEN string_to_array(regexp_replace(v, '^10\.0\.', ''), '.')::integer[]
    WHEN v ~ '^\d{2}(\.\d{1,4}){0,2}( ?\([a-z]\))?$' THEN
      (string_to_array(substring(v FROM '^[\d.]+'), '.')::integer[] || ARRAY[0, 0])[1:3]
      || coalesce(ascii(substring(v FROM '\(([a-z])\)')) - 96, 0)
    END
  FROM (SELECT lower(btrim(p_version)) AS v) x
$$;

-- One row per CVE and system. system: 'windows 26100', 'windows server 26100' (they share build numbers but get
-- different updates) or 'macos 15'. fixed_in: the lowest build that has the fix.
CREATE TABLE IF NOT EXISTS public.os_update_cves (
  system    text NOT NULL,
  cve_id    text NOT NULL,
  fixed_in  integer[] NOT NULL,
  PRIMARY KEY (system, cve_id)
);
-- One row per security update, made from os_update_cves.
CREATE TABLE IF NOT EXISTS public.os_updates (
  system    text NOT NULL,
  build     integer[] NOT NULL,
  label     text NOT NULL,      -- as people write it: '26100.7623', '15.7.3'
  released  date NOT NULL,      -- publication of the first CVE it fixes
  cves      integer NOT NULL,
  PRIMARY KEY (system, build)
);
INSERT INTO public.threat_intel_sources (source) VALUES ('os_updates') ON CONFLICT (source) DO NOTHING;

ALTER TABLE public.os_update_cves ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.os_updates     ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.os_update_cves, public.os_updates FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.os_update_cves, public.os_updates TO authenticated;
GRANT ALL ON public.os_update_cves, public.os_updates TO service_role;
DROP POLICY IF EXISTS os_update_cves_select_auth ON public.os_update_cves;
CREATE POLICY os_update_cves_select_auth ON public.os_update_cves FOR SELECT TO authenticated USING (true);
DROP POLICY IF EXISTS os_updates_select_auth ON public.os_updates;
CREATE POLICY os_updates_select_auth ON public.os_updates FOR SELECT TO authenticated USING (true);

-- Reads the CVEs that changed since the last run (all of them the first time). Returns the number of known updates.
CREATE OR REPLACE FUNCTION public.refresh_os_updates() RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_since timestamptz;
  v_count integer;
BEGIN
  SELECT updated_at - interval '1 day' INTO v_since FROM threat_intel_sources WHERE source = 'os_updates' FOR UPDATE;

  CREATE TEMP TABLE os_changed ON COMMIT DROP AS
    SELECT cve_id, vulnerability_status, raw_json FROM nvd_cves WHERE v_since IS NULL OR updated_at >= v_since;

  DELETE FROM os_update_cves o USING os_changed c WHERE o.cve_id = c.cve_id;
  INSERT INTO os_update_cves (system, cve_id, fixed_in)
  SELECT CASE WHEN f.vendor = 'apple' THEN 'macos ' ELSE CASE WHEN f.product ~ '^windows server' THEN 'windows server ' ELSE 'windows ' END END || f.build[1],
         f.cve_id, min(f.build)
    FROM (
      SELECT c.cve_id, x.vendor, x.product, os_update_version(v ->> 'lessThan') AS build
        FROM os_changed c,
             jsonb_array_elements(CASE WHEN jsonb_typeof(c.raw_json #> '{cve,affected}') = 'array' THEN c.raw_json #> '{cve,affected}' ELSE '[]' END) b,
             jsonb_array_elements(CASE WHEN jsonb_typeof(b -> 'affectedData') = 'array' THEN b -> 'affectedData' ELSE '[]' END) a,
             LATERAL (SELECT lower(btrim(a ->> 'vendor')) AS vendor, lower(btrim(a ->> 'product')) AS product) x,
             jsonb_array_elements(CASE WHEN jsonb_typeof(a -> 'versions') = 'array' THEN a -> 'versions' ELSE '[]' END) v
       WHERE coalesce(c.vulnerability_status, '') <> 'Rejected'
         AND coalesce(v ->> 'status', 'affected') = 'affected'
         AND ((x.vendor = 'microsoft' AND x.product ~ '^windows (server|\d+)\M' AND v ->> 'lessThan' ~ '^10\.0\.')
              OR (x.vendor = 'apple' AND x.product ~ '^macos\M'))
    ) f
   WHERE f.build IS NOT NULL
   GROUP BY 1, 2;
  DROP TABLE os_changed;

  DELETE FROM os_updates;
  INSERT INTO os_updates (system, build, label, released, cves)
  SELECT o.system, o.fixed_in,
         CASE WHEN o.system LIKE 'macos %'
              THEN o.fixed_in[1] || '.' || o.fixed_in[2] || CASE WHEN o.fixed_in[3] > 0 THEN '.' || o.fixed_in[3] ELSE '' END
                   || CASE WHEN o.fixed_in[4] > 0 THEN ' (' || chr(96 + o.fixed_in[4]) || ')' ELSE '' END
              ELSE array_to_string(o.fixed_in, '.') END,
         min(n.published)::date, count(*)
    FROM os_update_cves o JOIN nvd_cves n USING (cve_id)
   WHERE n.published IS NOT NULL
   GROUP BY o.system, o.fixed_in;
  -- A typing error in one CVE must not mark every PC as behind: updates only go up, so a build is not real
  -- when a well-documented lower one came out weeks later.
  DELETE FROM os_updates u WHERE EXISTS (
    SELECT 1 FROM os_updates l WHERE l.system = u.system AND l.build < u.build AND l.cves >= 5 AND l.released > u.released + 20);

  SELECT count(*) INTO v_count FROM os_updates;
  UPDATE threat_intel_sources SET updated_at = now(), attempted_at = now(), row_count = v_count, last_error = NULL,
         data_date = (SELECT max(released) FROM os_updates) WHERE source = 'os_updates';
  RETURN v_count;
END $$;

-- The updates that matter for one system and installed build.
--   hotpatch: the PC may use hotpatching (updates without a restart), which has its own build numbers between two
--   normal updates. A build that is not a normal one may therefore already have the next update.
CREATE OR REPLACE FUNCTION public.os_updates_missing(p_system text, p_build integer[], p_hotpatch boolean)
RETURNS TABLE (build integer[], label text, released date, cves integer, maybe_installed boolean)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = public AS $$
  SELECT u.build, u.label, u.released, u.cves,
         p_hotpatch AND row_number() OVER (ORDER BY u.build) = 1
           AND NOT EXISTS (SELECT 1 FROM os_updates k WHERE k.system = p_system AND k.build = p_build)
    FROM os_updates u
   WHERE u.system = p_system AND u.build > p_build
$$;

-- What an agent reports, in the terms above. No row for Linux and for Windows older than 10 / Server 2016.
CREATE OR REPLACE FUNCTION public.asset_os_build(p_name text, p_build text, p_release text, p_edition text)
RETURNS TABLE (system text, build integer[], installed text, hotpatch boolean)
LANGUAGE sql IMMUTABLE SECURITY INVOKER SET search_path = public AS $$
  SELECT CASE WHEN o.mac THEN 'macos ' WHEN o.server THEN 'windows server ' ELSE 'windows ' END || o.b[1],
         o.b, btrim(CASE WHEN o.mac THEN p_release ELSE p_build END),
         NOT o.mac AND CASE WHEN o.server THEN o.b[1] >= 26100 OR o.e ~ 'azure|turbine'
                            ELSE o.b[1] >= 26100 AND o.e ~ 'enterprise|education' END
    FROM (SELECT p_name ~* 'mac ?os|os x' AS mac, p_name ~* 'windows server' AS server,
                 lower(concat_ws(' ', p_name, p_edition)) AS e,
                 os_update_version(CASE WHEN p_name ~* 'mac ?os|os x' THEN p_release ELSE p_build END) AS b) o
   WHERE o.mac OR p_name ~* 'windows (1\d|server (2016|2019|20[2-9]\d))\M'
$$;

-- One row per active Windows PC and Mac the caller may see.
--   up_to_date  has the latest known security update
--   available   a newer one came out less than 14 days ago
--   overdue     a missed one is 14 or more days old (the UK Cyber Essentials limit for serious fixes)
--   unknown     reason: no_build (the agent did not send the full version), no_data (no CVEs for this version),
--               old_data (the NVD download has not finished for a week), hotpatch (see os_updates_missing)
CREATE OR REPLACE FUNCTION public.asset_os_updates()
RETURNS TABLE (agent_id text, status text, reason text, installed text, latest text, since date, cves integer, exploited integer)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = public AS $$
  WITH pc AS (
    SELECT a.id, o.* FROM agents a, LATERAL asset_os_build(a.os_name, a.os_build, a.os_display_version, a.os_edition) o
     WHERE a.status = 'active'
  ), kev AS MATERIALIZED (
    SELECT c.system, c.fixed_in FROM cve_threat_intel t JOIN os_update_cves c USING (cve_id)
      JOIN os_updates u ON u.system = c.system AND u.build = c.fixed_in
     WHERE t.kev
  ), state AS (   -- PCs on the same build have the same answer
    SELECT d.*, m.*,
           (SELECT u.label FROM os_updates u WHERE u.system = d.system ORDER BY u.build DESC LIMIT 1) AS latest,
           (SELECT count(*)::integer FROM kev k WHERE k.system = d.system AND k.fixed_in >= m.first_missing) AS exploited
      FROM (SELECT DISTINCT system, build, hotpatch FROM pc WHERE build IS NOT NULL) d,
           LATERAL (SELECT min(u.build) FILTER (WHERE NOT u.maybe_installed) AS first_missing,
                           min(u.released) FILTER (WHERE NOT u.maybe_installed) AS since,
                           coalesce(sum(u.cves) FILTER (WHERE NOT u.maybe_installed), 0)::integer AS cves,
                           coalesce(bool_or(u.maybe_installed), false) AS maybe
                      FROM os_updates_missing(d.system, d.build, d.hotpatch) u) m
  ), fresh AS (
    SELECT coalesce((SELECT updated_at > now() - interval '7 days' FROM threat_intel_sources WHERE source = 'os_updates'), false) AS ok
  )
  SELECT pc.id,
         CASE WHEN r.reason IS NOT NULL THEN 'unknown' WHEN s.since IS NULL THEN 'up_to_date'
              WHEN current_date - s.since >= 14 THEN 'overdue' ELSE 'available' END,
         r.reason, pc.installed, s.latest, s.since, coalesce(s.cves, 0), coalesce(s.exploited, 0)
    FROM pc CROSS JOIN fresh f
    LEFT JOIN state s ON s.system = pc.system AND s.build = pc.build AND s.hotpatch = pc.hotpatch
    CROSS JOIN LATERAL (SELECT CASE WHEN pc.build IS NULL THEN 'no_build' WHEN s.latest IS NULL THEN 'no_data'
                                    WHEN s.since IS NOT NULL THEN NULL WHEN s.maybe THEN 'hotpatch'
                                    WHEN NOT f.ok THEN 'old_data' END AS reason) r
   ORDER BY pc.id
$$;

-- The CVEs that the missing updates of one PC fix, for its page.
CREATE OR REPLACE FUNCTION public.asset_os_missing_cves(p_agent_id text)
RETURNS TABLE (cve_id text, fixed_in text, released date, severity text, cvss_score numeric, description text, kev boolean, kev_ransomware boolean)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = public AS $$
  SELECT c.cve_id, u.label, u.released, n.severity, n.cvss_score, n.description, coalesce(t.kev, false), coalesce(t.kev_ransomware, false)
    FROM agents a, LATERAL asset_os_build(a.os_name, a.os_build, a.os_display_version, a.os_edition) o,
         LATERAL os_updates_missing(o.system, o.build, o.hotpatch) u
    JOIN os_update_cves c ON c.fixed_in = u.build
    JOIN nvd_cves n ON n.cve_id = c.cve_id
    LEFT JOIN cve_threat_intel t ON t.cve_id = c.cve_id
   WHERE a.id = p_agent_id AND a.status = 'active' AND c.system = o.system AND NOT u.maybe_installed
   ORDER BY coalesce(t.kev, false) DESC, n.cvss_score DESC NULLS LAST, c.cve_id
$$;

REVOKE ALL ON FUNCTION public.refresh_os_updates() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.refresh_os_updates() TO service_role;
REVOKE ALL ON FUNCTION public.os_update_version(text), public.os_updates_missing(text, integer[], boolean),
  public.asset_os_build(text, text, text, text), public.asset_os_updates(), public.asset_os_missing_cves(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.os_update_version(text), public.os_updates_missing(text, integer[], boolean),
  public.asset_os_build(text, text, text, text), public.asset_os_updates(), public.asset_os_missing_cves(text) TO authenticated, service_role;

-- CVEs that are already stored. If this fails, the upgrade goes on and the next NVD download tries again.
DO $$
BEGIN
  PERFORM public.refresh_os_updates();
EXCEPTION WHEN others THEN
  RAISE WARNING 'os updates not filled yet: %', SQLERRM;
END $$;
