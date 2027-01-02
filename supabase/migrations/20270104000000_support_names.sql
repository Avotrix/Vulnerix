-- Fewer "Support date unknown" labels: find a product also by its full name ("Microsoft" + "SharePoint"), or when
-- vendor and product were filled in the wrong way round. Filled by support_dates.py. Replaces one function; no data changes.

-- support_names.name_key is 'vendor|product' or '|full name'. Only if the first way finds nothing, the next is tried.
CREATE OR REPLACE FUNCTION public.support_slugs(p_vendor text, p_product text) RETURNS text[]
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = public AS $$
  WITH k AS (SELECT support_name_key(p_vendor, p_product) AS key, support_name_key(p_product, p_vendor) AS swapped,
                    split_part(support_name_key(p_vendor, ''), '|', 1) AS v, split_part(support_name_key(p_product, ''), '|', 1) AS p),
  tries AS (
    SELECT 1 AS nr, key FROM k
    UNION ALL SELECT 1, regexp_replace(m.cpe_key, '[\s_-]+', '_', 'g') FROM vendor_product_map m, k WHERE m.affected_key = k.key
    UNION ALL SELECT 2, '|' || v || '_' || p FROM k
    UNION ALL SELECT 2, '|' || p FROM k WHERE v <> '' AND (p = v OR starts_with(p, v || '_'))   -- "Veeam" + "Veeam ONE"
    UNION ALL SELECT 3, swapped FROM k
    UNION ALL SELECT 3, regexp_replace(m.cpe_key, '[\s_-]+', '_', 'g') FROM vendor_product_map m, k WHERE m.affected_key = k.swapped
  ),
  hits AS (SELECT t.nr, n.slug FROM tries t JOIN support_names n ON n.name_key = t.key)
  SELECT array_agg(DISTINCT slug) FROM hits WHERE nr = (SELECT min(nr) FROM hits)
$$;

-- Fetch the data again at the next scheduler run, so that the new names are there at once.
UPDATE public.threat_intel_sources SET updated_at = NULL, attempted_at = NULL WHERE source = 'support';
