-- Admin control of the agent check-in (heartbeat) and inventory intervals.
-- Agents get their intervals from the portal on every check-in (agents clamp heartbeat 60..3600 s,
-- inventory 900 s..7 days). "All agents" also changes the column defaults, so new enrollments use them.

CREATE OR REPLACE FUNCTION public.admin_get_agent_schedule()
 RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE hb text; inv text;
BEGIN
  IF NOT public.is_admin() THEN RAISE EXCEPTION 'admin only' USING ERRCODE = '42501'; END IF;
  SELECT pg_get_expr(d.adbin, d.adrelid) INTO hb FROM pg_attrdef d JOIN pg_attribute a ON a.attrelid = d.adrelid AND a.attnum = d.adnum
   WHERE d.adrelid = 'public.agents'::regclass AND a.attname = 'heartbeat_interval_s';
  SELECT pg_get_expr(d.adbin, d.adrelid) INTO inv FROM pg_attrdef d JOIN pg_attribute a ON a.attrelid = d.adrelid AND a.attnum = d.adnum
   WHERE d.adrelid = 'public.agents'::regclass AND a.attname = 'inventory_interval_s';
  RETURN jsonb_build_object('heartbeat_s', nullif(regexp_replace(coalesce(hb, ''), '\D', '', 'g'), '')::int,
                            'inventory_s', nullif(regexp_replace(coalesce(inv, ''), '\D', '', 'g'), '')::int);
END $$;

-- p_agent_ids NULL = every agent + default for new agents
CREATE OR REPLACE FUNCTION public.admin_set_agent_schedule(p_heartbeat_s integer, p_inventory_s integer, p_agent_ids text[] DEFAULT NULL)
 RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE n integer;
BEGIN
  IF NOT public.is_admin() THEN RAISE EXCEPTION 'admin only' USING ERRCODE = '42501'; END IF;
  IF p_heartbeat_s IS NULL OR p_heartbeat_s NOT BETWEEN 60 AND 3600 THEN
    RAISE EXCEPTION 'check-in interval must be between 1 and 60 minutes';
  END IF;
  IF p_inventory_s IS NULL OR p_inventory_s NOT BETWEEN 900 AND 604800 THEN
    RAISE EXCEPTION 'inventory interval must be between 15 minutes and 7 days';
  END IF;
  IF p_inventory_s < p_heartbeat_s THEN RAISE EXCEPTION 'inventory interval cannot be shorter than the check-in interval'; END IF;
  IF p_agent_ids IS NULL THEN
    UPDATE agents SET heartbeat_interval_s = p_heartbeat_s, inventory_interval_s = p_inventory_s;
    GET DIAGNOSTICS n = ROW_COUNT;
    EXECUTE format('ALTER TABLE public.agents ALTER COLUMN heartbeat_interval_s SET DEFAULT %s', p_heartbeat_s);
    EXECUTE format('ALTER TABLE public.agents ALTER COLUMN inventory_interval_s SET DEFAULT %s', p_inventory_s);
  ELSE
    UPDATE agents SET heartbeat_interval_s = p_heartbeat_s, inventory_interval_s = p_inventory_s WHERE id = ANY (p_agent_ids);
    GET DIAGNOSTICS n = ROW_COUNT;
  END IF;
  INSERT INTO audit_log (actor, action, target_id, details)
  VALUES (coalesce(auth.jwt() ->> 'email', auth.uid()::text), 'agent_schedule_set', NULL,
          jsonb_build_object('heartbeat_s', p_heartbeat_s, 'inventory_s', p_inventory_s,
                             'scope', CASE WHEN p_agent_ids IS NULL THEN 'all agents + new agents' ELSE 'selected' END,
                             'agents', p_agent_ids, 'updated', n));
  RETURN n;
END $$;

REVOKE ALL ON FUNCTION public.admin_get_agent_schedule() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.admin_set_agent_schedule(integer, integer, text[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_get_agent_schedule() TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_set_agent_schedule(integer, integer, text[]) TO authenticated;
