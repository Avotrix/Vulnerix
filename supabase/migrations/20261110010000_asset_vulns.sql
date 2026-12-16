-- Migration B: asset CVE matching (separate from tech_stack / tech_stack_results).
-- asset_software_aliases (name -> vendor/product overrides), asset_vuln_results (matches),
-- asset_software_scan (per-software match status), plus helper RPCs used by the asset-cve-match
-- edge function. Matching reads only local nvd_cves / cert_in_cves. Idempotent.

-- ---------------------------------------------------------------- tables
CREATE TABLE IF NOT EXISTS public.asset_software_aliases (
  id            bigserial PRIMARY KEY,
  name_pattern  text NOT NULL,   -- case-insensitive regular expression tested against the software name
  vendor        text NOT NULL,   -- CPE vendor string exactly as used in NVD data
  product       text NOT NULL,   -- CPE product string exactly as used in NVD data
  UNIQUE (name_pattern, vendor, product)
);

CREATE TABLE IF NOT EXISTS public.asset_vuln_results (
  id                bigserial PRIMARY KEY,
  agent_id          text NOT NULL REFERENCES public.agents(id) ON DELETE CASCADE,
  software_name     text NOT NULL,
  version           text NOT NULL DEFAULT '',
  vendor            text,
  product           text,
  source            text NOT NULL,
  cve_match         text,
  severity          text,
  cert_in           text,
  severity_cert_in  text,
  description       text,
  cvss_score        numeric(4,1),
  last_modified     timestamptz,
  reference_url     text,
  scanned_at        timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT asset_vuln_results_uniq
    UNIQUE NULLS NOT DISTINCT (agent_id, software_name, version, cve_match, cert_in, source)
);
CREATE INDEX IF NOT EXISTS asset_vuln_results_agent_idx ON public.asset_vuln_results (agent_id);

CREATE TABLE IF NOT EXISTS public.asset_software_scan (
  id             bigserial PRIMARY KEY,
  agent_id       text NOT NULL REFERENCES public.agents(id) ON DELETE CASCADE,
  software_name  text NOT NULL,
  version        text NOT NULL DEFAULT '',
  publisher      text,
  status         text NOT NULL CHECK (status IN ('matched','mapped_no_cves','not_mapped','skipped','not_checked')),
  mapped_to      text,           -- "vendor:product[, vendor:product]" from local NVD data
  reason         text,
  cve_count      integer NOT NULL DEFAULT 0,
  scanned_at     timestamptz NOT NULL DEFAULT now(),
  UNIQUE (agent_id, software_name, version)
);
CREATE INDEX IF NOT EXISTS asset_software_scan_agent_idx ON public.asset_software_scan (agent_id);

-- ---------------------------------------------------------------- RLS + grants
ALTER TABLE public.asset_software_aliases ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.asset_vuln_results     ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.asset_software_scan    ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.asset_software_aliases, public.asset_vuln_results, public.asset_software_scan
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON SEQUENCE public.asset_software_aliases_id_seq, public.asset_vuln_results_id_seq,
                       public.asset_software_scan_id_seq
  FROM PUBLIC, anon, authenticated;

GRANT SELECT ON public.asset_software_aliases, public.asset_vuln_results, public.asset_software_scan TO authenticated;
GRANT ALL ON public.asset_software_aliases, public.asset_vuln_results, public.asset_software_scan TO service_role;
GRANT USAGE, SELECT ON SEQUENCE public.asset_software_aliases_id_seq, public.asset_vuln_results_id_seq,
                                public.asset_software_scan_id_seq TO service_role;

DROP POLICY IF EXISTS asset_software_aliases_select_auth ON public.asset_software_aliases;
CREATE POLICY asset_software_aliases_select_auth ON public.asset_software_aliases FOR SELECT TO authenticated USING (true);
DROP POLICY IF EXISTS asset_vuln_results_select_auth ON public.asset_vuln_results;
CREATE POLICY asset_vuln_results_select_auth ON public.asset_vuln_results FOR SELECT TO authenticated USING (true);
DROP POLICY IF EXISTS asset_software_scan_select_auth ON public.asset_software_scan;
CREATE POLICY asset_software_scan_select_auth ON public.asset_software_scan FOR SELECT TO authenticated USING (true);
-- Writes: service_role only (it bypasses RLS); no insert/update/delete policies for other roles.

-- ---------------------------------------------------------------- helper RPCs (service_role only)
-- Distinct CPE application vendor -> products present in the local NVD data, as one jsonb object.
CREATE OR REPLACE FUNCTION public.asset_cpe_catalog() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT coalesce(jsonb_object_agg(v, ps), '{}'::jsonb)
  FROM (
    SELECT v, jsonb_agg(p ORDER BY p) AS ps
    FROM (
      SELECT DISTINCT split_part(c, ':', 4) AS v, split_part(c, ':', 5) AS p
      FROM nvd_cves, unnest(cpe_values) AS c
      WHERE c LIKE 'cpe:2.3:a:%'
    ) d
    WHERE v <> '' AND p <> ''
    GROUP BY v
  ) g
$$;

-- CVEs whose CPE data names exactly vendor:product. Returns [{cve_id, cpe_matches}] where cpe_matches holds
-- only the entries for that vendor:product, so version ranges can be evaluated by the caller.
CREATE OR REPLACE FUNCTION public.asset_match_nvd(p_vendor text, p_product text) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT coalesce(jsonb_agg(jsonb_build_object('cve_id', n.cve_id, 'cpe_matches', f.m)), '[]'::jsonb)
  FROM nvd_cves n
  CROSS JOIN LATERAL (
    SELECT jsonb_agg(e) AS m
    FROM jsonb_array_elements(n.cpe_matches) AS e
    WHERE split_part(lower(e ->> 'criteria'), ':', 3) = 'a'
      AND split_part(lower(e ->> 'criteria'), ':', 4) = lower(p_vendor)
      AND split_part(lower(e ->> 'criteria'), ':', 5) = lower(p_product)
  ) f
  WHERE n.cpe_matches IS NOT NULL
    AND jsonb_typeof(n.cpe_matches) = 'array'
    AND strpos(public.cpe_text(n.cpe_values), ':' || lower(p_vendor) || ':' || lower(p_product) || ':') > 0
    AND f.m IS NOT NULL
$$;

-- Replace (p_reset) or append a chunk of one agent's scan output atomically per call.
CREATE OR REPLACE FUNCTION public.asset_store_scan(
  p_agent_id text, p_results jsonb, p_status jsonb, p_reset boolean
) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM agents WHERE id = p_agent_id) THEN RAISE EXCEPTION 'unknown agent'; END IF;
  PERFORM pg_advisory_xact_lock(hashtext('asset_store_scan:' || p_agent_id));
  IF p_reset THEN
    DELETE FROM asset_vuln_results  WHERE agent_id = p_agent_id;
    DELETE FROM asset_software_scan WHERE agent_id = p_agent_id;
  END IF;
  INSERT INTO asset_vuln_results (agent_id, software_name, version, vendor, product, source, cve_match, severity,
                                  cert_in, severity_cert_in, description, cvss_score, last_modified, reference_url)
    SELECT p_agent_id, left(e ->> 'software_name', 512), left(coalesce(e ->> 'version', ''), 128),
           e ->> 'vendor', e ->> 'product', e ->> 'source', e ->> 'cve_match', e ->> 'severity',
           e ->> 'cert_in', e ->> 'severity_cert_in', left(e ->> 'description', 4000),
           nullif(e ->> 'cvss_score', '')::numeric, nullif(e ->> 'last_modified', '')::timestamptz, e ->> 'reference_url'
    FROM jsonb_array_elements(coalesce(p_results, '[]'::jsonb)) AS e
    ON CONFLICT ON CONSTRAINT asset_vuln_results_uniq DO NOTHING;
  INSERT INTO asset_software_scan (agent_id, software_name, version, publisher, status, mapped_to, reason, cve_count)
    SELECT p_agent_id, left(e ->> 'software_name', 512), left(coalesce(e ->> 'version', ''), 128),
           left(e ->> 'publisher', 256), e ->> 'status', e ->> 'mapped_to', left(e ->> 'reason', 500),
           coalesce(nullif(e ->> 'cve_count', '')::integer, 0)
    FROM jsonb_array_elements(coalesce(p_status, '[]'::jsonb)) AS e
    ON CONFLICT (agent_id, software_name, version) DO NOTHING;
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY[
    'public.asset_cpe_catalog()',
    'public.asset_match_nvd(text,text)',
    'public.asset_store_scan(text,jsonb,jsonb,boolean)'
  ] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role', f);
  END LOOP;
END $$;

-- ---------------------------------------------------------------- alias seeds
-- vendor/product are the CPE strings used by NVD. The matcher uses an alias only if that vendor:product
-- exists in the local NVD data, so seeds for products without local CVEs are harmless.
INSERT INTO public.asset_software_aliases (name_pattern, vendor, product) VALUES
  ('^google chrome',                         'google',            'chrome'),
  ('^mozilla firefox',                       'mozilla',           'firefox'),
  ('^mozilla firefox.*esr',                  'mozilla',           'firefox_esr'),
  ('^mozilla thunderbird',                   'mozilla',           'thunderbird'),
  ('^microsoft edge( |$)',                   'microsoft',         'edge_chromium'),
  ('^7-zip',                                 '7-zip',             '7-zip'),
  ('^notepad\+\+',                           'notepad-plus-plus', 'notepad\+\+'),
  ('^vlc media player',                      'videolan',          'vlc_media_player'),
  ('^zoom( |$)',                             'zoom',              'workplace_desktop'),
  ('^zoom( |$)',                             'zoom',              'zoom'),
  ('^adobe (acrobat )?reader',               'adobe',             'acrobat_reader_dc'),
  ('^adobe (acrobat )?reader',               'adobe',             'acrobat_reader'),
  ('^adobe acrobat( \(64-bit\))?$',          'adobe',             'acrobat_dc'),
  ('^java( |\()',                            'oracle',            'jre'),
  ('^java( |\()',                            'oracle',            'jdk'),
  ('^python \d',                             'python',            'python'),
  ('^git( |$)',                              'git-scm',           'git'),
  ('^winrar',                                'rarlab',            'winrar'),
  ('^putty',                                 'putty',             'putty'),
  ('^openssl',                               'openssl',           'openssl'),
  ('^wireshark',                             'wireshark',         'wireshark'),
  ('^microsoft visual studio code',          'microsoft',         'visual_studio_code'),
  ('^node\.?js',                             'nodejs',            'node.js'),
  ('^docker desktop',                        'docker',            'docker_desktop'),
  ('^docker desktop',                        'docker',            'desktop'),
  ('^oracle vm virtualbox',                  'oracle',            'vm_virtualbox'),
  ('^microsoft teams',                       'microsoft',         'teams'),
  ('^microsoft (365|office 365)',            'microsoft',         '365_apps'),
  ('^microsoft onedrive',                    'microsoft',         'onedrive'),
  ('^microsoft remote desktop',              'microsoft',         'remote_desktop_client'),
  ('^powershell \d',                         'microsoft',         'powershell'),
  ('^foxit (pdf )?reader',                   'foxit',             'pdf_reader'),
  ('^filezilla',                             'filezilla-project', 'filezilla_client'),
  ('^anydesk',                               'anydesk',           'anydesk'),
  ('^curl( |$)',                             'haxx',              'curl'),
  ('^gimp',                                  'gimp',              'gimp'),
  ('^libreoffice',                           'libreoffice',       'libreoffice'),
  ('^openvpn',                               'openvpn',           'openvpn'),
  ('^sumatrapdf',                            'sumatrapdfreader',  'sumatrapdf'),
  ('^telegram desktop',                      'telegram',          'telegram_desktop'),
  ('^nmap',                                  'nmap',              'nmap')
ON CONFLICT (name_pattern, vendor, product) DO NOTHING;
