-- Migration A: Vulnerix agent portal (clients/tenants, enrollment tokens, agents,
-- inventory, audit, rate limit) + admin and agent RPCs + private installer bucket.
-- Idempotent: safe to re-apply. Writes go only through SECURITY DEFINER functions.

-- ---------------------------------------------------------------- tables
CREATE TABLE IF NOT EXISTS public.tenants (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name        text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 200),
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS tenants_name_lower_uidx ON public.tenants (lower(name));

CREATE TABLE IF NOT EXISTS public.enrollment_tokens (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id     uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  label         text,
  token_hash    text NOT NULL UNIQUE,
  token_prefix  text NOT NULL,
  created_at    timestamptz NOT NULL DEFAULT now(),
  created_by    text,
  expires_at    timestamptz,
  max_uses      integer CHECK (max_uses IS NULL OR max_uses > 0),
  use_count     integer NOT NULL DEFAULT 0,
  revoked_at    timestamptz
);
CREATE INDEX IF NOT EXISTS enrollment_tokens_tenant_idx ON public.enrollment_tokens (tenant_id);

CREATE TABLE IF NOT EXISTS public.agents (
  id                    text PRIMARY KEY,
  tenant_id             uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  machine_id            text NOT NULL,
  hostname              text,
  secret_hash           text NOT NULL,
  status                text NOT NULL DEFAULT 'active' CHECK (status IN ('active','retired','moved')),
  agent_version         text,
  os_name               text,
  os_build              text,
  os_display_version    text,
  os_edition            text,
  os_architecture       text,
  os_install_date       text,
  last_boot_time        text,
  manufacturer          text,
  model                 text,
  serial_number         text,
  bios_version          text,
  cpu                   text,
  cpu_cores             integer,
  logical_processors    integer,
  total_memory_bytes    bigint,
  domain                text,
  part_of_domain        boolean,
  logged_on_user        text,
  time_zone             text,
  last_ip               text,
  ip_primary            text,
  collection_errors     jsonb,
  enrolled_at           timestamptz NOT NULL DEFAULT now(),
  last_seen_at          timestamptz,
  last_inventory_at     timestamptz,
  inventory_requested   boolean NOT NULL DEFAULT false,
  heartbeat_interval_s  integer NOT NULL DEFAULT 300,
  inventory_interval_s  integer NOT NULL DEFAULT 21600,
  UNIQUE (tenant_id, machine_id)
);
CREATE INDEX IF NOT EXISTS agents_tenant_idx ON public.agents (tenant_id);
CREATE INDEX IF NOT EXISTS agents_last_seen_idx ON public.agents (last_seen_at);
CREATE INDEX IF NOT EXISTS agents_machine_idx ON public.agents (machine_id);

CREATE TABLE IF NOT EXISTS public.inventory_snapshots (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  agent_id      text NOT NULL REFERENCES public.agents(id) ON DELETE CASCADE,
  collected_at  timestamptz,
  received_at   timestamptz NOT NULL DEFAULT now(),
  payload       jsonb NOT NULL
);
CREATE INDEX IF NOT EXISTS inventory_snapshots_agent_idx ON public.inventory_snapshots (agent_id, received_at DESC);

CREATE TABLE IF NOT EXISTS public.installed_software (
  id                bigserial PRIMARY KEY,
  agent_id          text NOT NULL REFERENCES public.agents(id) ON DELETE CASCADE,
  tenant_id         uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  name              text NOT NULL,
  version           text,
  publisher         text,
  architecture      text,
  scope             text,
  user_name         text,
  install_date      text,
  install_location  text
);
CREATE INDEX IF NOT EXISTS installed_software_tenant_name_idx ON public.installed_software (tenant_id, name);
CREATE INDEX IF NOT EXISTS installed_software_agent_idx ON public.installed_software (agent_id);

CREATE TABLE IF NOT EXISTS public.hotfixes (
  id            bigserial PRIMARY KEY,
  agent_id      text NOT NULL REFERENCES public.agents(id) ON DELETE CASCADE,
  tenant_id     uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  hotfix_id     text NOT NULL,
  description   text,
  installed_on  text
);
CREATE INDEX IF NOT EXISTS hotfixes_agent_idx ON public.hotfixes (agent_id);

CREATE TABLE IF NOT EXISTS public.audit_log (
  id         bigserial PRIMARY KEY,
  tenant_id  uuid,
  actor      text,
  action     text NOT NULL,
  target_id  text,
  at         timestamptz NOT NULL DEFAULT now(),
  details    jsonb
);
CREATE INDEX IF NOT EXISTS audit_log_tenant_at_idx ON public.audit_log (tenant_id, at DESC);

CREATE TABLE IF NOT EXISTS public.agent_rate_limit (
  ip            text NOT NULL,
  window_start  timestamptz NOT NULL,
  hits          integer NOT NULL DEFAULT 0,
  PRIMARY KEY (ip, window_start)
);

-- ---------------------------------------------------------------- RLS + grants
ALTER TABLE public.tenants              ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.enrollment_tokens    ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.agents               ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.inventory_snapshots  ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.installed_software   ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.hotfixes             ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.audit_log            ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.agent_rate_limit     ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.tenants, public.enrollment_tokens, public.agents, public.inventory_snapshots,
              public.installed_software, public.hotfixes, public.audit_log, public.agent_rate_limit
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON SEQUENCE public.installed_software_id_seq, public.hotfixes_id_seq, public.audit_log_id_seq
  FROM PUBLIC, anon, authenticated;

GRANT SELECT (id, name, created_at) ON public.tenants TO authenticated;
GRANT SELECT (id, tenant_id, label, token_prefix, created_at, created_by, expires_at, max_uses, use_count, revoked_at)
  ON public.enrollment_tokens TO authenticated;
GRANT SELECT (id, tenant_id, machine_id, hostname, status, agent_version, os_name, os_build, os_display_version,
              os_edition, os_architecture, os_install_date, last_boot_time, manufacturer, model, serial_number,
              bios_version, cpu, cpu_cores, logical_processors, total_memory_bytes, domain, part_of_domain,
              logged_on_user, time_zone, last_ip, ip_primary, collection_errors, enrolled_at, last_seen_at,
              last_inventory_at, inventory_requested, heartbeat_interval_s, inventory_interval_s)
  ON public.agents TO authenticated;
GRANT SELECT ON public.installed_software, public.hotfixes, public.audit_log TO authenticated;

DROP POLICY IF EXISTS tenants_select_auth ON public.tenants;
CREATE POLICY tenants_select_auth ON public.tenants FOR SELECT TO authenticated USING (true);
DROP POLICY IF EXISTS enrollment_tokens_select_auth ON public.enrollment_tokens;
CREATE POLICY enrollment_tokens_select_auth ON public.enrollment_tokens FOR SELECT TO authenticated USING (true);
DROP POLICY IF EXISTS agents_select_auth ON public.agents;
CREATE POLICY agents_select_auth ON public.agents FOR SELECT TO authenticated USING (true);
DROP POLICY IF EXISTS installed_software_select_auth ON public.installed_software;
CREATE POLICY installed_software_select_auth ON public.installed_software FOR SELECT TO authenticated USING (true);
DROP POLICY IF EXISTS hotfixes_select_auth ON public.hotfixes;
CREATE POLICY hotfixes_select_auth ON public.hotfixes FOR SELECT TO authenticated USING (true);
DROP POLICY IF EXISTS audit_log_select_auth ON public.audit_log;
CREATE POLICY audit_log_select_auth ON public.audit_log FOR SELECT TO authenticated USING (true);
-- inventory_snapshots and agent_rate_limit: RLS on, no policies, no grants (service_role / definer functions only).

-- ---------------------------------------------------------------- helpers
CREATE OR REPLACE FUNCTION public.vx_safe_bigint(p text) RETURNS bigint
LANGUAGE sql IMMUTABLE SET search_path = public AS $$
  SELECT CASE WHEN p ~ '^[0-9]{1,18}$' THEN p::bigint ELSE NULL END
$$;

-- ---------------------------------------------------------------- admin RPCs (authenticated)
CREATE OR REPLACE FUNCTION public.create_client(p_name text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_name text := btrim(coalesce(p_name, '')); v_id uuid;
BEGIN
  IF length(v_name) = 0 OR length(v_name) > 200 THEN RAISE EXCEPTION 'invalid client name'; END IF;
  INSERT INTO tenants (name) VALUES (v_name) RETURNING id INTO v_id;
  INSERT INTO audit_log (tenant_id, actor, action, target_id, details)
    VALUES (v_id, coalesce(auth.jwt() ->> 'email', 'unknown'), 'client.create', v_id::text, jsonb_build_object('name', v_name));
  RETURN jsonb_build_object('id', v_id, 'name', v_name);
END $$;

CREATE OR REPLACE FUNCTION public.create_enrollment_token(
  p_tenant_id uuid, p_label text, p_expires_at timestamptz, p_max_uses integer
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_token text; v_id uuid; v_actor text := coalesce(auth.jwt() ->> 'email', 'unknown');
BEGIN
  IF NOT EXISTS (SELECT 1 FROM tenants WHERE id = p_tenant_id) THEN RAISE EXCEPTION 'unknown client'; END IF;
  IF p_max_uses IS NOT NULL AND p_max_uses <= 0 THEN RAISE EXCEPTION 'max uses must be positive'; END IF;
  v_token := 'vx_enr_' || replace(replace(replace(encode(extensions.gen_random_bytes(32), 'base64'), '+', '-'), '/', '_'), '=', '');
  INSERT INTO enrollment_tokens (tenant_id, label, token_hash, token_prefix, created_by, expires_at, max_uses)
    VALUES (p_tenant_id, left(p_label, 200), encode(sha256(convert_to(v_token, 'UTF8')), 'hex'),
            left(v_token, 10), v_actor, p_expires_at, p_max_uses)
    RETURNING id INTO v_id;
  INSERT INTO audit_log (tenant_id, actor, action, target_id, details)
    VALUES (p_tenant_id, v_actor, 'token.create', v_id::text,
            jsonb_build_object('label', left(p_label, 200), 'expires_at', p_expires_at, 'max_uses', p_max_uses));
  RETURN jsonb_build_object('id', v_id, 'token', v_token, 'token_prefix', left(v_token, 10));
END $$;

CREATE OR REPLACE FUNCTION public.revoke_enrollment_token(p_id uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_tenant uuid;
BEGIN
  UPDATE enrollment_tokens SET revoked_at = now() WHERE id = p_id AND revoked_at IS NULL RETURNING tenant_id INTO v_tenant;
  IF v_tenant IS NOT NULL THEN
    INSERT INTO audit_log (tenant_id, actor, action, target_id)
      VALUES (v_tenant, coalesce(auth.jwt() ->> 'email', 'unknown'), 'token.revoke', p_id::text);
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.request_inventory(p_agent_id text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_tenant uuid;
BEGIN
  UPDATE agents SET inventory_requested = true WHERE id = p_agent_id AND status = 'active' RETURNING tenant_id INTO v_tenant;
  IF v_tenant IS NOT NULL THEN
    INSERT INTO audit_log (tenant_id, actor, action, target_id)
      VALUES (v_tenant, coalesce(auth.jwt() ->> 'email', 'unknown'), 'agent.request_inventory', p_agent_id);
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.retire_agent(p_agent_id text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_tenant uuid;
BEGIN
  UPDATE agents SET status = 'retired', inventory_requested = false
    WHERE id = p_agent_id AND status <> 'retired' RETURNING tenant_id INTO v_tenant;
  IF v_tenant IS NOT NULL THEN
    INSERT INTO audit_log (tenant_id, actor, action, target_id)
      VALUES (v_tenant, coalesce(auth.jwt() ->> 'email', 'unknown'), 'agent.retire', p_agent_id);
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.get_asset_detail(p_agent_id text) RETURNS jsonb
LANGUAGE sql SECURITY DEFINER STABLE SET search_path = public AS $$
  SELECT jsonb_build_object(
    'agent', to_jsonb(a) - 'secret_hash',
    'tenant_name', t.name,
    'snapshot_collected_at', s.collected_at,
    'snapshot_received_at', s.received_at,
    'snapshot', CASE WHEN s.payload IS NULL THEN NULL ELSE (s.payload - 'software' - 'hotfixes') END
  )
  FROM agents a
  JOIN tenants t ON t.id = a.tenant_id
  LEFT JOIN LATERAL (
    SELECT collected_at, received_at, payload FROM inventory_snapshots
    WHERE agent_id = a.id ORDER BY received_at DESC LIMIT 1
  ) s ON true
  WHERE a.id = p_agent_id
$$;

CREATE OR REPLACE FUNCTION public.search_software(p_tenant_id uuid, p_name_like text, p_version_like text)
RETURNS TABLE (agent_id text, hostname text, tenant_id uuid, tenant_name text, name text, version text,
               publisher text, last_seen_at timestamptz)
LANGUAGE sql SECURITY DEFINER STABLE SET search_path = public AS $$
  SELECT s.agent_id, a.hostname, s.tenant_id, t.name, s.name, s.version, s.publisher, a.last_seen_at
  FROM installed_software s
  JOIN agents a ON a.id = s.agent_id
  JOIN tenants t ON t.id = s.tenant_id
  WHERE (p_tenant_id IS NULL OR s.tenant_id = p_tenant_id)
    AND a.status = 'active'
    AND (coalesce(p_name_like, '') = '' OR s.name ILIKE '%' || p_name_like || '%')
    AND (coalesce(p_version_like, '') = '' OR s.version ILIKE '%' || p_version_like || '%')
  ORDER BY s.name, s.version, a.hostname
  LIMIT 1000
$$;

-- ---------------------------------------------------------------- agent RPCs (service_role)
CREATE OR REPLACE FUNCTION public.agent_rate_limit_hit(p_ip text, p_limit integer) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_window timestamptz := date_trunc('minute', now()); v_hits integer;
BEGIN
  DELETE FROM agent_rate_limit WHERE window_start < now() - interval '10 minutes';
  INSERT INTO agent_rate_limit AS r (ip, window_start, hits) VALUES (left(coalesce(p_ip, 'unknown'), 64), v_window, 1)
    ON CONFLICT (ip, window_start) DO UPDATE SET hits = r.hits + 1
    RETURNING hits INTO v_hits;
  RETURN v_hits <= p_limit;
END $$;

CREATE OR REPLACE FUNCTION public.enroll_agent(
  p_token_hash text, p_machine_id text, p_hostname text, p_os_name text, p_os_version text,
  p_agent_version text, p_ip text, p_new_agent_id text, p_secret_hash text
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  tok enrollment_tokens%ROWTYPE;
  v_agent_id text;
  v_hb integer; v_inv integer;
  v_machine text := left(btrim(coalesce(p_machine_id, '')), 128);
BEGIN
  IF v_machine = '' THEN RETURN jsonb_build_object('ok', false, 'error', 'bad_request'); END IF;
  SELECT * INTO tok FROM enrollment_tokens WHERE token_hash = p_token_hash FOR UPDATE;
  IF NOT FOUND OR tok.revoked_at IS NOT NULL
     OR (tok.expires_at IS NOT NULL AND tok.expires_at <= now())
     OR (tok.max_uses IS NOT NULL AND tok.use_count >= tok.max_uses) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_token');
  END IF;

  -- same machine under another tenant: mark old agents moved
  UPDATE agents SET status = 'moved', inventory_requested = false
    WHERE machine_id = v_machine AND tenant_id <> tok.tenant_id AND status = 'active';

  SELECT id INTO v_agent_id FROM agents WHERE tenant_id = tok.tenant_id AND machine_id = v_machine FOR UPDATE;
  IF FOUND THEN
    UPDATE agents SET secret_hash = p_secret_hash, status = 'active', hostname = left(p_hostname, 255),
        os_name = left(p_os_name, 255), os_build = left(p_os_version, 64), agent_version = left(p_agent_version, 64),
        last_ip = left(p_ip, 64), last_seen_at = now()
      WHERE id = v_agent_id
      RETURNING heartbeat_interval_s, inventory_interval_s INTO v_hb, v_inv;
  ELSE
    v_agent_id := p_new_agent_id;
    INSERT INTO agents (id, tenant_id, machine_id, hostname, secret_hash, status, agent_version, os_name, os_build, last_ip, last_seen_at)
      VALUES (v_agent_id, tok.tenant_id, v_machine, left(p_hostname, 255), p_secret_hash, 'active',
              left(p_agent_version, 64), left(p_os_name, 255), left(p_os_version, 64), left(p_ip, 64), now())
      RETURNING heartbeat_interval_s, inventory_interval_s INTO v_hb, v_inv;
  END IF;

  UPDATE enrollment_tokens SET use_count = use_count + 1 WHERE id = tok.id;
  INSERT INTO audit_log (tenant_id, actor, action, target_id, details)
    VALUES (tok.tenant_id, 'agent', 'agent.enroll', v_agent_id,
            jsonb_build_object('hostname', left(p_hostname, 255), 'token_id', tok.id, 'ip', left(p_ip, 64)));
  RETURN jsonb_build_object('ok', true, 'agent_id', v_agent_id, 'tenant_id', tok.tenant_id,
                            'heartbeat_interval_s', v_hb, 'inventory_interval_s', v_inv);
END $$;

CREATE OR REPLACE FUNCTION public.ingest_inventory(p_agent_id text, p_payload jsonb, p_ip text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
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
           CASE WHEN jsonb_typeof(n -> 'gateways') = 'array' AND jsonb_array_length(n -> 'gateways') > 0 THEN 0 ELSE 1 END AS rnk
    FROM jsonb_array_elements(v_nic) AS n,
         LATERAL jsonb_array_elements_text(CASE WHEN jsonb_typeof(n -> 'ipAddresses') = 'array' THEN n -> 'ipAddresses' ELSE '[]'::jsonb END) AS ip_text
    WHERE jsonb_typeof(n) = 'object' AND ip_text <> '' AND ip_text NOT LIKE '%:%'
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
END $$;

-- ---------------------------------------------------------------- function privileges
DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY[
    'public.vx_safe_bigint(text)',
    'public.create_client(text)',
    'public.create_enrollment_token(uuid,text,timestamptz,integer)',
    'public.revoke_enrollment_token(uuid)',
    'public.request_inventory(text)',
    'public.retire_agent(text)',
    'public.get_asset_detail(text)',
    'public.search_software(uuid,text,text)',
    'public.agent_rate_limit_hit(text,integer)',
    'public.enroll_agent(text,text,text,text,text,text,text,text,text)',
    'public.ingest_inventory(text,jsonb,text)'
  ] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated', f);
  END LOOP;
END $$;

GRANT EXECUTE ON FUNCTION public.create_client(text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.create_enrollment_token(uuid,text,timestamptz,integer) TO authenticated;
GRANT EXECUTE ON FUNCTION public.revoke_enrollment_token(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.request_inventory(text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.retire_agent(text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_asset_detail(text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.search_software(uuid,text,text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.vx_safe_bigint(text) TO service_role;
GRANT EXECUTE ON FUNCTION public.agent_rate_limit_hit(text,integer) TO service_role;
GRANT EXECUTE ON FUNCTION public.enroll_agent(text,text,text,text,text,text,text,text,text) TO service_role;
GRANT EXECUTE ON FUNCTION public.ingest_inventory(text,jsonb,text) TO service_role;

-- ---------------------------------------------------------------- seed + bucket
INSERT INTO public.tenants (name) VALUES ('Avotrix'), ('GLTT') ON CONFLICT DO NOTHING;

INSERT INTO storage.buckets (id, name, public) VALUES ('agent-installers', 'agent-installers', false)
  ON CONFLICT (id) DO NOTHING;
