-- Missing Windows and macOS updates, two corrections (see 20270105000000_os_updates.sql). Replaces two functions.
--   * A Mac could be called up to date when Apple had published several CVEs of an old update late.
--   * A PC that uses hotpatching could be called overdue in a month with a second, out-of-band update.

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
  -- A typing error in a CVE must not mark every PC as behind: builds only go up, so one named by one or two CVEs
  -- is not real when a well-documented lower one came out weeks later. Not for Apple, which often publishes CVEs
  -- of old updates late.
  DELETE FROM os_updates u WHERE u.system LIKE 'windows %' AND u.cves <= 2 AND EXISTS (
    SELECT 1 FROM os_updates l WHERE l.system = u.system AND l.build < u.build AND l.cves >= 5 AND l.released > u.released + 20);

  SELECT count(*) INTO v_count FROM os_updates;
  UPDATE threat_intel_sources SET updated_at = now(), attempted_at = now(), row_count = v_count, last_error = NULL,
         data_date = (SELECT max(released) FROM os_updates) WHERE source = 'os_updates';
  RETURN v_count;
END $$;

-- The updates that matter for one system and installed build.
--   maybe_installed: the PC may use hotpatching (updates without a restart). Its builds are numbered apart, below the
--   normal ones of the same month, and the CVEs do not name them. So a build that is not a normal one may already have
--   the fixes of the next month, including that month's out-of-band updates.
CREATE OR REPLACE FUNCTION public.os_updates_missing(p_system text, p_build integer[], p_hotpatch boolean)
RETURNS TABLE (build integer[], label text, released date, cves integer, maybe_installed boolean)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = public AS $$
  SELECT u.build, u.label, u.released, u.cves,
         p_hotpatch AND u.released < first_value(u.released) OVER (ORDER BY u.build) + 25
           AND NOT EXISTS (SELECT 1 FROM os_updates k WHERE k.system = p_system AND k.build = p_build)
    FROM os_updates u
   WHERE u.system = p_system AND u.build > p_build
$$;

-- If this fails, the upgrade goes on and the next NVD download tries again.
DO $$
BEGIN
  PERFORM public.refresh_os_updates();
EXCEPTION WHEN others THEN
  RAISE WARNING 'os updates not refreshed yet: %', SQLERRM;
END $$;
