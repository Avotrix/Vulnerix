-- 20261208000000_name_mapping.sql
-- Automatic vendor/product name mapping (no manual alias list).
-- Since April 2026 NVD adds CPE only to some CVEs; most new CVEs carry only the
-- CNA "affected" block, whose names differ from CPE (n8n-io / n8n vs n8n:n8n,
-- Splunk / Splunk Enterprise vs splunk:splunk). The mapping is learned from CVEs
-- that have BOTH: exactly one CPE product and exactly one affected product.
-- A pair is kept when seen in >= p_min_support CVEs and in >= p_min_share of the
-- CVEs that use that affected name. daily_nvd_extract.py refreshes it.
-- Idempotent.

CREATE TABLE IF NOT EXISTS public.vendor_product_map (
    affected_key text NOT NULL,          -- vendor|product from the affected block (normalised)
    cpe_key      text NOT NULL,          -- vendor|product from CPE
    support      integer NOT NULL,       -- CVEs where both appear
    total        integer NOT NULL,       -- CVEs (single-product) using affected_key
    updated_at   timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (affected_key, cpe_key)
);
CREATE INDEX IF NOT EXISTS vendor_product_map_cpe_idx ON public.vendor_product_map (cpe_key);
REVOKE ALL ON TABLE public.vendor_product_map FROM anon, authenticated;
GRANT SELECT ON TABLE public.vendor_product_map TO authenticated;
GRANT ALL ON TABLE public.vendor_product_map TO service_role;

CREATE OR REPLACE FUNCTION public.refresh_vendor_product_map(p_min_support integer DEFAULT 3, p_min_share numeric DEFAULT 0.9)
 RETURNS integer
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
DECLARE n integer;
BEGIN
  CREATE TEMP TABLE IF NOT EXISTS _vx_pairs (a text, c text) ON COMMIT DROP;
  TRUNCATE _vx_pairs;
  INSERT INTO _vx_pairs (a, c)
  SELECT x.ak[1], x.ck[1]
  FROM (
    SELECT public.nvd_affected_keys(n.raw_json) ak,
           array(SELECT DISTINCT split_part(m->>'criteria', ':', 4) || '|' || split_part(m->>'criteria', ':', 5)
                 FROM jsonb_array_elements(n.cpe_matches) m) ck
    FROM public.nvd_cves n
    WHERE jsonb_typeof(n.cpe_matches) = 'array' AND jsonb_array_length(n.cpe_matches) > 0
      AND jsonb_typeof(n.raw_json->'cve'->'affected') = 'array'
      AND coalesce(n.raw_json->'cve'->>'vulnStatus', '') <> 'Rejected'
  ) x
  WHERE cardinality(x.ak) = 1 AND cardinality(x.ck) = 1;

  DELETE FROM public.vendor_product_map;
  INSERT INTO public.vendor_product_map (affected_key, cpe_key, support, total)
  SELECT p.a, p.c, p.support, t.total
  FROM (SELECT a, c, count(*) support FROM _vx_pairs GROUP BY a, c) p
  JOIN (SELECT a, count(*) total FROM _vx_pairs GROUP BY a) t USING (a)
  WHERE p.a <> p.c AND p.support >= p_min_support AND p.support::numeric / t.total >= p_min_share;
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
END;
$function$;
REVOKE EXECUTE ON FUNCTION public.refresh_vendor_product_map(integer, numeric) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.refresh_vendor_product_map(integer, numeric) TO service_role;

-- Candidates for one product and its learned affected names. Indexed: trigram on
-- CPE text, GIN on the affected keys (&& = any of the keys).
CREATE OR REPLACE FUNCTION public.match_nvd_cves_v3(p_vendor text, p_product text, p_keys text[], p_limit integer DEFAULT 2000, p_since timestamp with time zone DEFAULT NULL::timestamp with time zone)
 RETURNS TABLE(cve_id text, description text, cvss_score numeric, severity text, attack_vector text, last_modified timestamp with time zone,
               reference_url text, cpe_matches jsonb, affected jsonb, cna text, vuln_status text)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'extensions'
AS $function$
  select n.cve_id, n.description, n.cvss_score, n.severity, n.attack_vector, n.last_modified, n.reference_url, n.cpe_matches,
         n.raw_json->'cve'->'affected', n.raw_json->'cve'->>'sourceIdentifier', n.raw_json->'cve'->>'vulnStatus'
  from nvd_cves n
  where ( (public.cpe_text(n.cpe_values) ilike '%' || p_vendor || '%' and public.cpe_text(n.cpe_values) ilike '%' || p_product || '%')
          or public.nvd_affected_keys(n.raw_json) && (array[p_vendor || '|' || p_product] || coalesce(p_keys, '{}'::text[])) )
    and (p_since is null or n.last_modified >= p_since)
  order by n.last_modified desc nulls last
  limit p_limit;
$function$;
REVOKE EXECUTE ON FUNCTION public.match_nvd_cves_v3(text, text, text[], integer, timestamp with time zone) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.match_nvd_cves_v3(text, text, text[], integer, timestamp with time zone) TO authenticated, service_role;

-- First fill (runs in seconds on an empty table; ~30 s on 135k CVEs).
SELECT public.refresh_vendor_product_map();
