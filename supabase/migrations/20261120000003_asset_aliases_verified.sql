-- aliases verified by hand against the NVD CPE dictionary (2026-11-20)
INSERT INTO public.asset_software_aliases (name_pattern, vendor, product)
SELECT v.* FROM (VALUES
  ('^(zywall |zyxel )?secuextender', 'zyxel',     'secuextender_ssl_vpn'),
  ('^seqrite endpoint',              'seqrite',   'end_point_security'),
  ('^teams machine-wide installer',  'microsoft', 'teams')
) AS v(name_pattern, vendor, product)
WHERE NOT EXISTS (SELECT 1 FROM public.asset_software_aliases a WHERE a.name_pattern = v.name_pattern);
