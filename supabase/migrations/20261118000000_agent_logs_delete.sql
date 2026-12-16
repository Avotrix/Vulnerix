-- Agent & install logs, and permanent delete of retired/moved agents. Idempotent.

-- install reports / failed enrollments can arrive without a known tenant
ALTER TABLE public.audit_log ALTER COLUMN tenant_id DROP NOT NULL;
CREATE INDEX IF NOT EXISTS audit_log_at_idx ON public.audit_log (at DESC);

-- Permanently delete a retired or moved agent and everything that belongs to it
-- (software, hotfixes, snapshots, scan and vulnerability rows cascade).
CREATE OR REPLACE FUNCTION public.delete_agent(p_agent_id text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_tenant uuid; v_host text; v_status text; v_machine text;
BEGIN
  SELECT tenant_id, hostname, status, machine_id INTO v_tenant, v_host, v_status, v_machine
    FROM agents WHERE id = p_agent_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'agent not found'; END IF;
  IF v_status NOT IN ('retired', 'moved') THEN
    RAISE EXCEPTION 'only retired or moved agents can be deleted (retire it first)';
  END IF;
  DELETE FROM agents WHERE id = p_agent_id;
  INSERT INTO audit_log (tenant_id, actor, action, target_id, details)
    VALUES (v_tenant, coalesce(auth.jwt() ->> 'email', 'unknown'), 'agent.delete', p_agent_id,
            jsonb_build_object('hostname', v_host, 'machineId', v_machine, 'previousStatus', v_status));
END $$;
REVOKE ALL ON FUNCTION public.delete_agent(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.delete_agent(text) TO authenticated, service_role;

-- Read agent/install logs for the admin panel (dev: any logged-in user, like the rest of Assets)
CREATE OR REPLACE FUNCTION public.list_agent_logs(p_limit integer DEFAULT 500)
RETURNS TABLE (id bigint, at timestamptz, client text, actor text, action text, target_id text, details jsonb)
LANGUAGE sql SECURITY DEFINER STABLE SET search_path = public AS $$
  SELECT l.id, l.at, t.name, l.actor, l.action, l.target_id, l.details
  FROM audit_log l LEFT JOIN tenants t ON t.id = l.tenant_id
  ORDER BY l.at DESC
  LIMIT least(greatest(coalesce(p_limit, 500), 1), 2000);
$$;
REVOKE ALL ON FUNCTION public.list_agent_logs(integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.list_agent_logs(integer) TO authenticated, service_role;
