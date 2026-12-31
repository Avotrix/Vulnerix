-- Asset matching for CVEs that NVD has not analysed yet (no CPE data): use the CVE's "affected" block
-- (vendor/CNA data). Linux packages are found by product name (package or source package name), so the
-- product names get their own index (nvd_affected_keys indexes vendor|product).
CREATE OR REPLACE FUNCTION public.nvd_affected_products(j jsonb)
 RETURNS text[] LANGUAGE sql IMMUTABLE PARALLEL SAFE SET search_path TO 'public' AS $function$
  select coalesce(array_agg(distinct regexp_replace(lower(btrim(a->>'product')), '[[:space:]_-]+', '_', 'g')), '{}'::text[])
  from jsonb_array_elements(case when jsonb_typeof(j->'cve'->'affected')='array' then j->'cve'->'affected' else '[]'::jsonb end) b,
       jsonb_array_elements(case when jsonb_typeof(b->'affectedData')='array' then b->'affectedData' else '[]'::jsonb end) a
  where a->>'product' is not null and lower(btrim(a->>'product')) not in ('', 'n/a')
$function$;

CREATE INDEX IF NOT EXISTS nvd_affected_products_idx ON public.nvd_cves USING gin (nvd_affected_products(raw_json));

-- One row per affected entry that names one of p_products, for CVEs without CPE data (rejected CVEs left out).
CREATE OR REPLACE FUNCTION public.asset_affected_cves(p_products text[])
 RETURNS TABLE(cve_id text, product text, vendor text, versions jsonb, default_status text, severity text, cvss_score numeric,
               description text, published timestamptz, last_modified timestamptz, reference_url text)
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $function$
  select n.cve_id, k.p, btrim(a->>'vendor'), coalesce(a->'versions', '[]'::jsonb), coalesce(a->>'defaultStatus', ''),
         n.severity, n.cvss_score, n.description, n.published, n.last_modified, n.reference_url
  from nvd_cves n,
       jsonb_array_elements(case when jsonb_typeof(n.raw_json->'cve'->'affected')='array' then n.raw_json->'cve'->'affected' else '[]'::jsonb end) b,
       jsonb_array_elements(case when jsonb_typeof(b->'affectedData')='array' then b->'affectedData' else '[]'::jsonb end) a,
       lateral (select regexp_replace(lower(btrim(a->>'product')), '[[:space:]_-]+', '_', 'g') p) k
  where nvd_affected_products(n.raw_json) && p_products
    and (n.cpe_matches is null or jsonb_array_length(n.cpe_matches) = 0)
    and coalesce(n.vulnerability_status, '') <> 'Rejected'
    and k.p = any(p_products)
  order by n.cve_id, k.p
$function$;
REVOKE ALL ON FUNCTION public.asset_affected_cves(text[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.asset_affected_cves(text[]) TO service_role;
