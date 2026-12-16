-- Migration C: per-agent counts for the Assets list (PostgREST caps responses at 1000 rows, so counts
-- must be aggregated in the database) and an atomic staged commit for asset scans so overlapping
-- scans of one agent cannot interleave. Idempotent.
CREATE OR REPLACE FUNCTION public.asset_counts()
RETURNS TABLE (agent_id text, software_count bigint, vuln_count bigint)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT a.id,
         (SELECT count(*) FROM installed_software s WHERE s.agent_id = a.id),
         (SELECT coalesce(sum(c.cve_count), 0)::bigint FROM asset_software_scan c WHERE c.agent_id = a.id)
  FROM agents a
$$;
REVOKE ALL ON FUNCTION public.asset_counts() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.asset_counts() TO authenticated;

CREATE TABLE IF NOT EXISTS public.asset_scan_staging (
  scan_id     uuid NOT NULL,
  seq         integer NOT NULL,
  agent_id    text NOT NULL,
  results     jsonb NOT NULL DEFAULT '[]'::jsonb,
  status      jsonb NOT NULL DEFAULT '[]'::jsonb,
  created_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (scan_id, seq)
);
ALTER TABLE public.asset_scan_staging ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.asset_scan_staging FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.asset_scan_staging TO service_role;

-- Replace one agent's scan output with the staged chunks of p_scan_id in a single transaction.
CREATE OR REPLACE FUNCTION public.asset_commit_scan(p_agent_id text, p_scan_id uuid)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM agents WHERE id = p_agent_id) THEN RAISE EXCEPTION 'unknown agent'; END IF;
  PERFORM pg_advisory_xact_lock(hashtext('asset_store_scan:' || p_agent_id));
  DELETE FROM asset_vuln_results  WHERE agent_id = p_agent_id;
  DELETE FROM asset_software_scan WHERE agent_id = p_agent_id;
  INSERT INTO asset_vuln_results (agent_id, software_name, version, vendor, product, source, cve_match, severity,
                                  cert_in, severity_cert_in, description, cvss_score, last_modified, reference_url)
    SELECT p_agent_id, left(e ->> 'software_name', 512), left(coalesce(e ->> 'version', ''), 128),
           e ->> 'vendor', e ->> 'product', e ->> 'source', e ->> 'cve_match', e ->> 'severity',
           e ->> 'cert_in', e ->> 'severity_cert_in', left(e ->> 'description', 4000),
           nullif(e ->> 'cvss_score', '')::numeric, nullif(e ->> 'last_modified', '')::timestamptz, e ->> 'reference_url'
    FROM asset_scan_staging st, jsonb_array_elements(st.results) AS e
    WHERE st.scan_id = p_scan_id AND st.agent_id = p_agent_id
    ON CONFLICT ON CONSTRAINT asset_vuln_results_uniq DO NOTHING;
  INSERT INTO asset_software_scan (agent_id, software_name, version, publisher, status, mapped_to, reason, cve_count)
    SELECT p_agent_id, left(e ->> 'software_name', 512), left(coalesce(e ->> 'version', ''), 128),
           left(e ->> 'publisher', 256), e ->> 'status', e ->> 'mapped_to', left(e ->> 'reason', 500),
           coalesce(nullif(e ->> 'cve_count', '')::integer, 0)
    FROM asset_scan_staging st, jsonb_array_elements(st.status) AS e
    WHERE st.scan_id = p_scan_id AND st.agent_id = p_agent_id
    ON CONFLICT (agent_id, software_name, version) DO NOTHING;
  DELETE FROM asset_scan_staging WHERE scan_id = p_scan_id OR created_at < now() - interval '1 day';
END $$;
REVOKE ALL ON FUNCTION public.asset_commit_scan(text, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.asset_commit_scan(text, uuid) TO service_role;