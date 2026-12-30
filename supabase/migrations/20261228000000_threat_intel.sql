-- "Fix these first": which CVEs attackers have used (CISA KEV) or are likely to use soon (FIRST EPSS).
-- Filled by threat_intel.py, which global_scheduler starts. Adds new objects only; nothing existing changes.

CREATE TABLE IF NOT EXISTS public.cve_threat_intel (
  cve_id               text PRIMARY KEY,
  kev                  boolean NOT NULL DEFAULT false,   -- in CISA's Known Exploited Vulnerabilities catalog
  kev_date_added       date,
  kev_due_date         date,                             -- CISA's deadline for US federal agencies
  kev_ransomware       boolean NOT NULL DEFAULT false,   -- known use in ransomware campaigns
  epss                 numeric(6,5),                     -- chance of exploitation in the next 30 days, 0..1
  epss_percentile      numeric(6,5)
);
CREATE INDEX IF NOT EXISTS cve_threat_intel_kev_idx ON public.cve_threat_intel (cve_id) WHERE kev;

-- One row per feed: when it was last tried and updated, and the last error.
CREATE TABLE IF NOT EXISTS public.threat_intel_sources (
  source        text PRIMARY KEY,
  data_date     date,          -- date of the data, set by the publisher
  row_count     integer,
  updated_at    timestamptz,   -- last successful update
  attempted_at  timestamptz,
  last_error    text
);
INSERT INTO public.threat_intel_sources (source) VALUES ('kev'), ('epss') ON CONFLICT (source) DO NOTHING;

ALTER TABLE public.cve_threat_intel     ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.threat_intel_sources ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.cve_threat_intel, public.threat_intel_sources FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.cve_threat_intel TO authenticated;
GRANT SELECT (source, data_date, row_count, updated_at) ON public.threat_intel_sources TO authenticated;
GRANT ALL ON public.cve_threat_intel, public.threat_intel_sources TO service_role;
DROP POLICY IF EXISTS cve_threat_intel_select_auth ON public.cve_threat_intel;
CREATE POLICY cve_threat_intel_select_auth ON public.cve_threat_intel FOR SELECT TO authenticated USING (true);
DROP POLICY IF EXISTS threat_intel_sources_select_auth ON public.threat_intel_sources;
CREATE POLICY threat_intel_sources_select_auth ON public.threat_intel_sources FOR SELECT TO authenticated USING (true);
-- Writes: threat_intel.py only (database owner).

-- Exploit data for a list of CVEs (labels on the Advisories and asset pages).
CREATE OR REPLACE FUNCTION public.cve_threat_intel_for(p_cve_ids text[])
RETURNS TABLE (cve_id text, kev boolean, kev_date_added date, kev_due_date date, kev_ransomware boolean, epss numeric)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = public AS $$
  SELECT t.cve_id, t.kev, t.kev_date_added, t.kev_due_date, t.kev_ransomware, t.epss
    FROM cve_threat_intel t
   WHERE t.cve_id = ANY (p_cve_ids)
   ORDER BY t.cve_id
$$;

-- The signed-in user's CVEs worth fixing first, one row per CVE and program version:
--   known exploited (KEV), or likely to be (EPSS >= p_min_epss), or not scored yet but critical (CVSS >= 9).
-- Tech stack rows are the user's own; asset rows cover all active assets, for callers who may see Assets.
-- Runs with the caller's rights, so row-level security applies.
CREATE OR REPLACE FUNCTION public.fix_first_candidates(p_min_epss numeric)
RETURNS TABLE (source text, vendor text, product text, version text, cve_id text, severity text, cvss_score numeric,
               cert_in text, kev boolean, kev_date_added date, kev_due_date date, kev_ransomware boolean, epss numeric,
               assets jsonb)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = public AS $$
  WITH found AS (   -- filtered before grouping, so only the urgent rows are grouped
    SELECT 'tech_stack'::text AS source, min(r.vendor) AS vendor, min(r.product_name) AS product, coalesce(r.version, '') AS version,
           r.cve_match AS cve_id, max(r.severity_cve) AS severity, max(r.cvss_score) AS cvss_score,
           max(nullif(r.cert_in, '')) AS cert_in, '[]'::jsonb AS assets
      FROM tech_stack_results r
      LEFT JOIN cve_threat_intel t ON t.cve_id = r.cve_match
     WHERE r.email_id = (auth.jwt() ->> 'email') AND r.cve_match <> ''
       AND (t.kev OR t.epss >= p_min_epss OR (t.epss IS NULL AND r.cvss_score >= 9))
     GROUP BY lower(r.vendor), lower(r.product_name), coalesce(r.version, ''), r.cve_match
    UNION ALL
    SELECT 'asset', NULL, v.software_name, v.version, v.cve_match, max(v.severity), max(v.cvss_score),
           max(nullif(v.cert_in, '')),
           jsonb_agg(DISTINCT jsonb_build_object('id', a.id, 'hostname', coalesce(a.hostname, a.id)))
      FROM asset_vuln_results v
      JOIN agents a ON a.id = v.agent_id AND a.status = 'active'
      LEFT JOIN cve_threat_intel t ON t.cve_id = v.cve_match
     WHERE v.cve_match <> '' AND NOT v.low_confidence
       AND (t.kev OR t.epss >= p_min_epss OR (t.epss IS NULL AND v.cvss_score >= 9))
     GROUP BY v.software_name, v.version, v.cve_match
  )
  SELECT f.source, f.vendor, f.product, f.version, f.cve_id, f.severity, f.cvss_score, f.cert_in,
         coalesce(t.kev, false), t.kev_date_added, t.kev_due_date, coalesce(t.kev_ransomware, false), t.epss, f.assets
    FROM found f
    LEFT JOIN cve_threat_intel t ON t.cve_id = f.cve_id
   ORDER BY coalesce(t.kev, false) DESC, t.epss DESC NULLS LAST, f.cvss_score DESC NULLS LAST,
            f.cve_id, f.source, f.product, f.version
$$;

REVOKE ALL ON FUNCTION public.cve_threat_intel_for(text[]), public.fix_first_candidates(numeric) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.cve_threat_intel_for(text[]), public.fix_first_candidates(numeric) TO authenticated, service_role;
