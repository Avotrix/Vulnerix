-- End-of-support dates: which products, and which operating systems on PCs, no longer get security updates.
-- Filled by support_dates.py (data of endoflife.date, MIT license), which global_scheduler starts.
-- Adds new objects only; nothing existing changes.

CREATE TABLE IF NOT EXISTS public.support_products (
  slug   text PRIMARY KEY,     -- endoflife.date product name, for example 'php'
  label  text NOT NULL,
  link   text
);
CREATE TABLE IF NOT EXISTS public.support_names (
  name_key  text NOT NULL,     -- vendor|product, see support_name_key
  slug      text NOT NULL REFERENCES public.support_products(slug) ON DELETE CASCADE,
  PRIMARY KEY (name_key, slug)
);
CREATE TABLE IF NOT EXISTS public.support_cycles (
  slug            text NOT NULL REFERENCES public.support_products(slug) ON DELETE CASCADE,
  cycle           text NOT NULL,            -- release line, for example '8.2'
  label           text,
  released        date,
  ended           boolean NOT NULL,         -- used when there is no date
  ends_on         date,                     -- last day of security updates
  extended_until  date,                     -- last day of the vendor's extended (mostly paid) support
  PRIMARY KEY (slug, cycle)
);
INSERT INTO public.threat_intel_sources (source) VALUES ('support') ON CONFLICT (source) DO NOTHING;

ALTER TABLE public.support_products ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.support_names    ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.support_cycles   ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.support_products, public.support_names, public.support_cycles FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.support_products, public.support_names, public.support_cycles TO authenticated;
GRANT ALL ON public.support_products, public.support_names, public.support_cycles TO service_role;
DROP POLICY IF EXISTS support_products_select_auth ON public.support_products;
CREATE POLICY support_products_select_auth ON public.support_products FOR SELECT TO authenticated USING (true);
DROP POLICY IF EXISTS support_names_select_auth ON public.support_names;
CREATE POLICY support_names_select_auth ON public.support_names FOR SELECT TO authenticated USING (true);
DROP POLICY IF EXISTS support_cycles_select_auth ON public.support_cycles;
CREATE POLICY support_cycles_select_auth ON public.support_cycles FOR SELECT TO authenticated USING (true);
-- Writes: support_dates.py only (database owner).

-- Same normalisation as the CVE matching: lower case, '_' for spaces and dashes. Same as name_key() in support_dates.py.
CREATE OR REPLACE FUNCTION public.support_name_key(p_vendor text, p_product text) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path = public AS $$
  SELECT regexp_replace(lower(btrim(coalesce(p_vendor, ''))), '[\s_-]+', '_', 'g') || '|' ||
         regexp_replace(lower(btrim(coalesce(p_product, ''))), '[\s_-]+', '_', 'g')
$$;

-- Products of endoflife.date for a vendor and product name, also through the names learned from CVE data.
CREATE OR REPLACE FUNCTION public.support_slugs(p_vendor text, p_product text) RETURNS text[]
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = public AS $$
  WITH k AS (SELECT support_name_key(p_vendor, p_product) AS key)
  SELECT array_agg(DISTINCT n.slug)
    FROM support_names n
   WHERE n.name_key = (SELECT key FROM k)
      OR n.name_key IN (SELECT regexp_replace(m.cpe_key, '[\s_-]+', '_', 'g') FROM vendor_product_map m WHERE m.affected_key = (SELECT key FROM k))
$$;

-- Support status of one version. No row = unknown: a wrong "supported" or "ended" is worse than none.
--   ended      no more security updates
--   soon       they stop within 90 days (not for products replaced every few weeks, such as browsers)
--   supported
-- A version belongs to the longest release line it starts with (8.2.5 -> 8.2). A line can have variants with
-- their own dates (13.0, 13.0-sp3). When these disagree, the answer is only given if all of them have ended.
CREATE OR REPLACE FUNCTION public.support_status(p_slugs text[], p_version text, p_exact boolean DEFAULT false)
RETURNS TABLE (status text, label text, cycle text, ends_on date, extended_until date, link text)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = public AS $$
  WITH v AS (SELECT regexp_replace(lower(btrim(coalesce(p_version, ''))), '^v(?=\d)', '') AS v),
  line AS (
    SELECT c.slug, max(length(c.cycle)) AS len
      FROM support_cycles c, v
     WHERE c.slug = ANY (p_slugs) AND v.v <> ''
       AND (v.v = c.cycle OR (NOT p_exact AND starts_with(v.v, c.cycle) AND substr(v.v, length(c.cycle) + 1, 1) ~ '[-._+: ]'))
     GROUP BY c.slug
  ),
  found AS (
    SELECT c.*
      FROM support_cycles c JOIN line USING (slug), v
     WHERE c.cycle = left(v.v, line.len)
        OR (NOT p_exact AND starts_with(c.cycle, left(v.v, line.len) || '-'))
    UNION ALL   -- no such line: the version can be a marketing name ("2019") or leave out the variant
    SELECT c.*
      FROM support_cycles c, v
     WHERE c.slug = ANY (p_slugs) AND v.v <> '' AND NOT p_exact AND NOT EXISTS (SELECT 1 FROM line l WHERE l.slug = c.slug)
       AND (split_part(lower(c.label), ' ', 1) = v.v OR starts_with(c.cycle, v.v || '-'))
  ),
  dated AS (SELECT f.*, coalesce(f.ends_on < current_date, f.ended) AS is_over FROM found f),
  verdict AS (SELECT count(DISTINCT (d.ends_on, d.is_over)) = 1 OR bool_and(d.is_over) AS clear FROM dated d)
  SELECT CASE WHEN d.is_over THEN 'ended'
              WHEN d.ends_on <= current_date + 90 AND coalesce(d.ends_on - d.released, 999) > 180 THEN 'soon'
              ELSE 'supported' END,
         p.label, d.cycle, d.ends_on, CASE WHEN d.extended_until >= current_date THEN d.extended_until END, p.link
    FROM dated d JOIN support_products p USING (slug)
   WHERE (SELECT clear FROM verdict)
   ORDER BY d.ends_on DESC NULLS LAST, d.extended_until DESC NULLS LAST, d.cycle
   LIMIT 1
$$;

-- Operating systems, named the way the agents report them.
CREATE OR REPLACE FUNCTION public.support_status_os(p_name text, p_release text, p_edition text DEFAULT NULL)
RETURNS TABLE (status text, label text, cycle text, ends_on date, extended_until date, link text)
LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path = public AS $$
DECLARE
  n text := lower(coalesce(p_name, ''));
  r text := lower(btrim(coalesce(p_release, '')));
  e text := n || ' ' || lower(coalesce(p_edition, ''));
  v text;
  slug text;
BEGIN
  IF n ~ 'windows server' THEN
    v := substring(n FROM 'server\D*(\d{4})');
    IF v IS NULL THEN RETURN; END IF;   -- semi-annual releases ("Windows Server 23H2")
    RETURN QUERY SELECT * FROM support_status(ARRAY['windows-server'], v || CASE WHEN n ~ '\mr2\M' THEN '-r2' ELSE '' END);
  ELSIF n ~ 'windows (10|11)\M' THEN
    IF r !~ '^\d\d(h\d|\d\d)$' THEN RETURN; END IF;
    v := substring(n FROM 'windows (1\d)') || '-' || r;
    IF e ~ 'ltsc|ltsb|enterprises|iotenterprises' THEN
      RETURN QUERY SELECT * FROM support_status(ARRAY['windows'], v || CASE WHEN e ~ 'iot' THEN '-iot-lts' ELSE '-e-lts' END, true);
      RETURN;
    END IF;
    -- Some releases have one date for all editions, others a later one for Enterprise and Education.
    RETURN QUERY SELECT * FROM support_status(ARRAY['windows'], v, true);
    IF NOT FOUND THEN
      RETURN QUERY SELECT * FROM support_status(ARRAY['windows'], v || CASE WHEN e ~ 'enterprise|education' THEN '-e' ELSE '-w' END, true);
    END IF;
  ELSE
    slug := CASE WHEN n ~ 'mac ?os|os x' THEN 'macos' WHEN n ~ 'ubuntu' THEN 'ubuntu' WHEN n ~ 'debian' THEN 'debian'
                 WHEN n ~ 'red hat enterprise' THEN 'rhel' WHEN n ~ 'centos stream' THEN 'centos-stream' WHEN n ~ 'centos' THEN 'centos'
                 WHEN n ~ 'rocky' THEN 'rocky-linux' WHEN n ~ 'alma' THEN 'almalinux' WHEN n ~ 'oracle linux' THEN 'oracle-linux'
                 WHEN n ~ 'amazon linux' THEN 'amazon-linux' WHEN n ~ 'fedora' THEN 'fedora' END;
    IF slug IS NULL THEN RETURN; END IF;
    RETURN QUERY SELECT * FROM support_status(ARRAY[slug], coalesce(substring(r FROM '^\d+(?:\.\d+)*'), substring(n FROM '\d+(?:\.\d+)*')));
  END IF;
END $$;

-- The signed-in user's tech stack products with their support status; status NULL = no data for this product.
-- Returns nothing until the data has been downloaded once. Runs with the caller's rights, so row-level
-- security applies; the alert mails (service role) pass the account's email.
CREATE OR REPLACE FUNCTION public.tech_stack_support(p_email text DEFAULT NULL)
RETURNS TABLE (id uuid, org_name text, vendor text, product text, version text,
               status text, label text, cycle text, ends_on date, extended_until date, link text)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = public AS $$
  SELECT t.id, t.org_name, t.vendor, t.product_name, t.version, s.*
    FROM tech_stack t
    LEFT JOIN LATERAL (
      SELECT * FROM support_status(
        support_slugs(t.vendor, t.product_name),
        -- Java versions before 9 are written 1.8.0
        CASE WHEN lower(t.product_name) ~ '^(jdk|jre|java)' THEN regexp_replace(t.version, '^1\.(?=[5-8])', '') ELSE t.version END)
      WHERE lower(t.vendor) <> 'microsoft' OR lower(t.product_name) !~ '^windows[ _](server|1[01])'
      UNION ALL   -- NVD names Windows releases as products: windows_11_24h2, windows_server_2019
      SELECT o.* FROM support_status(
        CASE WHEN lower(t.product_name) ~ 'server' THEN ARRAY['windows-server'] ELSE ARRAY['windows'] END,
        regexp_replace(regexp_replace(lower(btrim(t.product_name || CASE WHEN t.product_name ~* '(\d\dh\d|[ _]\d{4})$' THEN '' ELSE ' ' || coalesce(t.version, '') END)),
                       '^windows[ _](server[ _])?', ''), '[ _]+', '-', 'g')) o
      WHERE lower(t.vendor) = 'microsoft' AND lower(t.product_name) ~ '^windows[ _](server|1[01])'
      LIMIT 1
    ) s ON true
   WHERE t.email_id = coalesce(p_email, auth.jwt() ->> 'email')
     AND EXISTS (SELECT 1 FROM support_cycles)
   ORDER BY s.ends_on NULLS LAST, t.vendor, t.product_name, t.version, t.id
$$;

-- Operating systems of all PCs the caller may see.
CREATE OR REPLACE FUNCTION public.asset_os_support()
RETURNS TABLE (agent_id text, status text, label text, cycle text, ends_on date, extended_until date, link text)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = public AS $$
  SELECT a.id, s.* FROM agents a, LATERAL support_status_os(a.os_name, a.os_display_version, a.os_edition) s ORDER BY a.id
$$;

-- Programs on one PC. Not for Linux: there the distribution keeps patching packages whose original maker has
-- stopped, so only the distribution's own date (asset_os_support) counts.
CREATE OR REPLACE FUNCTION public.asset_software_support(p_agent_id text)
RETURNS TABLE (software_name text, version text, status text, label text, cycle text, ends_on date, extended_until date, link text)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = public AS $$
  SELECT x.software_name, x.version, s.*
    FROM (SELECT DISTINCT w.software_name, w.version, w.mapped_to
            FROM asset_software_scan w JOIN agents a ON a.id = w.agent_id
           WHERE w.agent_id = p_agent_id AND w.mapped_to <> '' AND a.os_name ~* 'windows|mac ?os|os x') x,
         LATERAL support_status(
           (SELECT array_agg(DISTINCT g) FROM unnest(string_to_array(x.mapped_to, ', ')) m,
                   unnest(support_slugs(split_part(m, ':', 1), split_part(m, ':', 2))) g),
           x.version) s
   ORDER BY x.software_name, x.version
$$;

REVOKE ALL ON FUNCTION public.support_name_key(text, text), public.support_slugs(text, text), public.support_status(text[], text, boolean),
  public.support_status_os(text, text, text), public.tech_stack_support(text), public.asset_os_support(), public.asset_software_support(text)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.support_name_key(text, text), public.support_slugs(text, text), public.support_status(text[], text, boolean),
  public.support_status_os(text, text, text), public.tech_stack_support(text), public.asset_os_support(), public.asset_software_support(text)
  TO authenticated, service_role;
