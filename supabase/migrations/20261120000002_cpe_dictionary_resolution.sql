-- NVD CPE dictionary resolution cache (lazy: filled only from software agents report) + published date
ALTER TABLE public.asset_vuln_results ADD COLUMN IF NOT EXISTS published timestamptz;

CREATE TABLE IF NOT EXISTS public.cpe_resolution (
  norm_key             text PRIMARY KEY,
  raw_name_sample      text,
  raw_publisher_sample text,
  cpe_vendor           text,
  cpe_product          text,
  confidence           numeric(4,3),
  status               text NOT NULL CHECK (status IN ('resolved','needs_review','unmatched','failed')),
  source               text NOT NULL DEFAULT 'nvd_api' CHECK (source IN ('nvd_api','manual')),
  candidates           jsonb,
  resolved_at          timestamptz NOT NULL DEFAULT now(),
  retry_after          timestamptz,
  hit_count            integer NOT NULL DEFAULT 0,
  last_seen_at         timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS cpe_resolution_vp_idx ON public.cpe_resolution (cpe_vendor, cpe_product);
CREATE INDEX IF NOT EXISTS cpe_resolution_status_idx ON public.cpe_resolution (status);

CREATE TABLE IF NOT EXISTS public.cpe_lookup_queue (
  norm_key        text PRIMARY KEY,
  raw_name        text NOT NULL,
  raw_publisher   text,
  agent_ids       text[] NOT NULL DEFAULT '{}',
  attempts        integer NOT NULL DEFAULT 0,
  next_attempt_at timestamptz NOT NULL DEFAULT now(),
  enqueued_at     timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS cpe_lookup_queue_next_idx ON public.cpe_lookup_queue (next_attempt_at);

-- service role only (edge functions / worker); no policies = no access for anon/authenticated
ALTER TABLE public.cpe_resolution ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.cpe_lookup_queue ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.cpe_resolution, public.cpe_lookup_queue FROM anon, authenticated;

CREATE OR REPLACE FUNCTION public.cpe_enqueue(p_agent_id text, p_items jsonb)
 RETURNS integer
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  WITH ins AS (
    INSERT INTO cpe_lookup_queue (norm_key, raw_name, raw_publisher, agent_ids)
    SELECT DISTINCT ON (e ->> 'norm_key') left(e ->> 'norm_key', 300), left(e ->> 'name', 512), left(e ->> 'publisher', 256), ARRAY[p_agent_id]
    FROM jsonb_array_elements(p_items) AS e
    WHERE coalesce(e ->> 'norm_key', '') <> ''
    ON CONFLICT (norm_key) DO UPDATE
      SET agent_ids = (SELECT array_agg(DISTINCT x) FROM unnest(cpe_lookup_queue.agent_ids || EXCLUDED.agent_ids) AS x)
    RETURNING 1)
  SELECT count(*)::integer FROM ins
$function$;
REVOKE ALL ON FUNCTION public.cpe_enqueue(text, jsonb) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.asset_commit_scan(p_agent_id text, p_scan_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM agents WHERE id = p_agent_id) THEN RAISE EXCEPTION 'unknown agent'; END IF;
  PERFORM pg_advisory_xact_lock(hashtext('asset_store_scan:' || p_agent_id));
  DELETE FROM asset_vuln_results  WHERE agent_id = p_agent_id;
  DELETE FROM asset_software_scan WHERE agent_id = p_agent_id;
  INSERT INTO asset_vuln_results (agent_id, software_name, version, vendor, product, source, cve_match, severity,
                                  cert_in, severity_cert_in, description, cvss_score, last_modified, reference_url, low_confidence, published)
    SELECT p_agent_id, left(e ->> 'software_name', 512), left(coalesce(e ->> 'version', ''), 128),
           e ->> 'vendor', e ->> 'product', e ->> 'source', e ->> 'cve_match', e ->> 'severity',
           e ->> 'cert_in', e ->> 'severity_cert_in', left(e ->> 'description', 4000),
           nullif(e ->> 'cvss_score', '')::numeric, nullif(e ->> 'last_modified', '')::timestamptz, e ->> 'reference_url',
           coalesce((e ->> 'low_confidence')::boolean, false), nullif(e ->> 'published', '')::timestamptz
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
END $function$;
