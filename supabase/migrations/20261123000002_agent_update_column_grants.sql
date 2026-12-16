-- agents uses column-level SELECT grants (secret_hash is never exposed). Expose the self-update
-- status columns added in 20261123000000_agent_updates.sql; row access is still limited by RLS.
GRANT SELECT (update_target_version, auto_update, update_status, update_message, update_status_at)
  ON public.agents TO authenticated;
NOTIFY pgrst, 'reload schema';
