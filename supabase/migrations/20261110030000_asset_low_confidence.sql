-- Migration D: low-confidence flag for wildcard/"-" CPE version matches. Idempotent.
ALTER TABLE public.asset_vuln_results ADD COLUMN IF NOT EXISTS low_confidence boolean NOT NULL DEFAULT false;
GRANT SELECT (low_confidence) ON public.asset_vuln_results TO authenticated;

CREATE OR REPLACE FUNCTION public.asset_commit_scan(p_agent_id text, p_scan_id uuid)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM agents WHERE id = p_agent_id) THEN RAISE EXCEPTION 'unknown agent'; END IF;
  PERFORM pg_advisory_xact_lock(hashtext('asset_store_scan:' || p_agent_id));
  DELETE FROM asset_vuln_results  WHERE agent_id = p_agent_id;
  DELETE FROM asset_software_scan WHERE agent_id = p_agent_id;
  INSERT INTO asset_vuln_results (agent_id, software_name, version, vendor, product, source, cve_match, severity,
                                  cert_in, severity_cert_in, description, cvss_score, last_modified, reference_url, low_confidence)
    SELECT p_agent_id, left(e ->> 'software_name', 512), left(coalesce(e ->> 'version', ''), 128),
           e ->> 'vendor', e ->> 'product', e ->> 'source', e ->> 'cve_match', e ->> 'severity',
           e ->> 'cert_in', e ->> 'severity_cert_in', left(e ->> 'description', 4000),
           nullif(e ->> 'cvss_score', '')::numeric, nullif(e ->> 'last_modified', '')::timestamptz, e ->> 'reference_url',
           coalesce((e ->> 'low_confidence')::boolean, false)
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