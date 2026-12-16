-- asset fixes: OS-aware NVD matching data, primary IP ignores 169.254/loopback, hourly inventory
CREATE OR REPLACE FUNCTION public.asset_match_nvd(p_vendor text, p_product text)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT coalesce(jsonb_agg(jsonb_build_object('cve_id', n.cve_id, 'cpe_matches', f.m,
           'configurations', n.raw_json #> '{cve,configurations}', 'description', left(n.description, 400))), '[]'::jsonb)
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
$function$;

CREATE OR REPLACE FUNCTION public.ingest_inventory(p_agent_id text, p_payload jsonb, p_ip text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_tenant uuid;
  v_collected timestamptz;
  v_ip text;
  v_sw jsonb := CASE WHEN jsonb_typeof(p_payload -> 'software') = 'array' THEN p_payload -> 'software' ELSE '[]'::jsonb END;
  v_hf jsonb := CASE WHEN jsonb_typeof(p_payload -> 'hotfixes') = 'array' THEN p_payload -> 'hotfixes' ELSE '[]'::jsonb END;
  v_nic jsonb := CASE WHEN jsonb_typeof(p_payload -> 'networkAdapters') = 'array' THEN p_payload -> 'networkAdapters' ELSE '[]'::jsonb END;
  v_errs jsonb := CASE WHEN jsonb_typeof(p_payload -> 'collectionErrors') = 'array' THEN p_payload -> 'collectionErrors' ELSE '[]'::jsonb END;
BEGIN
  SELECT tenant_id INTO v_tenant FROM agents WHERE id = p_agent_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'unknown agent'; END IF;

  BEGIN
    v_collected := (p_payload ->> 'collectedAt')::timestamptz;
  EXCEPTION WHEN others THEN v_collected := NULL;
  END;

  INSERT INTO inventory_snapshots (agent_id, collected_at, payload) VALUES (p_agent_id, v_collected, p_payload);
  DELETE FROM inventory_snapshots WHERE agent_id = p_agent_id AND id NOT IN (
    SELECT id FROM inventory_snapshots WHERE agent_id = p_agent_id ORDER BY received_at DESC, id LIMIT 30);

  -- primary IPv4: adapter with a gateway first, then any
  SELECT ip INTO v_ip FROM (
    SELECT ip_text AS ip,
           CASE WHEN jsonb_typeof(n -> 'gateways') = 'array' AND EXISTS (SELECT 1 FROM jsonb_array_elements_text(n -> 'gateways') g WHERE g NOT IN ('', '0.0.0.0') AND g NOT LIKE '%:%') THEN 0 ELSE 1 END AS rnk
    FROM jsonb_array_elements(v_nic) AS n,
         LATERAL jsonb_array_elements_text(CASE WHEN jsonb_typeof(n -> 'ipAddresses') = 'array' THEN n -> 'ipAddresses' ELSE '[]'::jsonb END) AS ip_text
    WHERE jsonb_typeof(n) = 'object' AND ip_text <> '' AND ip_text NOT LIKE '%:%' AND ip_text NOT LIKE '169.254.%' AND ip_text NOT LIKE '127.%' AND ip_text <> '0.0.0.0'
  ) q ORDER BY rnk LIMIT 1;

  UPDATE agents SET
    hostname = coalesce(left(p_payload #>> '{host,hostname}', 255), hostname),
    agent_version = coalesce(left(p_payload ->> 'agentVersion', 64), agent_version),
    os_name = coalesce(left(p_payload #>> '{os,name}', 255), os_name),
    os_build = coalesce(left(p_payload #>> '{os,build}', 64), os_build),
    os_display_version = left(p_payload #>> '{os,displayVersion}', 64),
    os_edition = left(p_payload #>> '{os,edition}', 128),
    os_architecture = left(p_payload #>> '{os,architecture}', 32),
    os_install_date = left(p_payload #>> '{os,installDate}', 64),
    last_boot_time = left(p_payload #>> '{os,lastBootTime}', 64),
    manufacturer = left(p_payload #>> '{hardware,manufacturer}', 255),
    model = left(p_payload #>> '{hardware,model}', 255),
    serial_number = left(p_payload #>> '{hardware,serialNumber}', 255),
    bios_version = left(p_payload #>> '{hardware,biosVersion}', 255),
    cpu = left(p_payload #>> '{hardware,cpu}', 255),
    cpu_cores = least(vx_safe_bigint(p_payload #>> '{hardware,cpuCores}'), 2147483647)::integer,
    logical_processors = least(vx_safe_bigint(p_payload #>> '{hardware,logicalProcessors}'), 2147483647)::integer,
    total_memory_bytes = vx_safe_bigint(p_payload #>> '{hardware,totalMemoryBytes}'),
    domain = left(p_payload #>> '{host,domain}', 255),
    part_of_domain = CASE p_payload #>> '{host,partOfDomain}' WHEN 'true' THEN true WHEN 'false' THEN false ELSE NULL END,
    logged_on_user = left(p_payload #>> '{host,loggedOnUser}', 255),
    time_zone = left(p_payload #>> '{host,timeZone}', 128),
    ip_primary = v_ip,
    last_ip = coalesce(left(p_ip, 64), last_ip),
    collection_errors = v_errs,
    last_seen_at = now(),
    last_inventory_at = now(),
    inventory_requested = false
  WHERE id = p_agent_id;

  DELETE FROM installed_software WHERE agent_id = p_agent_id;
  INSERT INTO installed_software (agent_id, tenant_id, name, version, publisher, architecture, scope, user_name, install_date, install_location)
    SELECT p_agent_id, v_tenant, left(e ->> 'name', 512), left(e ->> 'version', 128), left(e ->> 'publisher', 256),
           left(e ->> 'architecture', 16), left(e ->> 'scope', 16), left(e ->> 'user', 256),
           left(e ->> 'installDate', 64), left(e ->> 'installLocation', 1024)
    FROM jsonb_array_elements(v_sw) WITH ORDINALITY AS t(e, ord)
    WHERE ord <= 20000 AND jsonb_typeof(e) = 'object' AND coalesce(btrim(e ->> 'name'), '') <> '';

  DELETE FROM hotfixes WHERE agent_id = p_agent_id;
  INSERT INTO hotfixes (agent_id, tenant_id, hotfix_id, description, installed_on)
    SELECT p_agent_id, v_tenant, left(e ->> 'id', 64), left(e ->> 'description', 512), left(e ->> 'installedOn', 64)
    FROM jsonb_array_elements(v_hf) WITH ORDINALITY AS t(e, ord)
    WHERE ord <= 5000 AND jsonb_typeof(e) = 'object' AND coalesce(btrim(e ->> 'id'), '') <> '';
END $function$;

ALTER TABLE public.agents ALTER COLUMN inventory_interval_s SET DEFAULT 3600;
ALTER TABLE public.agents ALTER COLUMN heartbeat_interval_s SET DEFAULT 300;
UPDATE public.agents SET inventory_interval_s = 3600, heartbeat_interval_s = 300, inventory_requested = true;
