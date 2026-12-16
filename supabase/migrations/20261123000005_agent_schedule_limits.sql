-- Agent schedule limits (admin decision 2026-11-23):
--   check-in  900 s (15 min) .. 86400 s (24 h), default 900 s
--   inventory 3600 s (1 h)   .. 86400 s (24 h), default 3600 s
UPDATE public.agents SET heartbeat_interval_s = 900;
UPDATE public.agents SET inventory_interval_s = least(greatest(inventory_interval_s, 3600), 86400);
ALTER TABLE public.agents ALTER COLUMN heartbeat_interval_s SET DEFAULT 900;
ALTER TABLE public.agents ALTER COLUMN inventory_interval_s SET DEFAULT 3600;
ALTER TABLE public.agents DROP CONSTRAINT IF EXISTS agents_heartbeat_interval_range;
ALTER TABLE public.agents DROP CONSTRAINT IF EXISTS agents_inventory_interval_range;
ALTER TABLE public.agents ADD CONSTRAINT agents_heartbeat_interval_range CHECK (heartbeat_interval_s BETWEEN 900 AND 86400);
ALTER TABLE public.agents ADD CONSTRAINT agents_inventory_interval_range CHECK (inventory_interval_s BETWEEN 3600 AND 86400);

CREATE OR REPLACE FUNCTION public.admin_set_agent_schedule(p_heartbeat_s integer, p_inventory_s integer, p_agent_ids text[] DEFAULT NULL)
 RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE n integer;
BEGIN
  IF NOT public.is_admin() THEN RAISE EXCEPTION 'admin only' USING ERRCODE = '42501'; END IF;
  IF p_heartbeat_s IS NULL OR p_heartbeat_s NOT BETWEEN 900 AND 86400 THEN
    RAISE EXCEPTION 'check-in interval must be between 900 seconds (15 minutes) and 86400 seconds (24 hours)';
  END IF;
  IF p_inventory_s IS NULL OR p_inventory_s NOT BETWEEN 3600 AND 86400 THEN
    RAISE EXCEPTION 'inventory interval must be between 3600 seconds (1 hour) and 86400 seconds (24 hours)';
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
