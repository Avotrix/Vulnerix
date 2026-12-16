-- Columns used by src/pages/Settings.tsx, global_scheduler.sh and send-notifications that were never
-- created by a migration (Settings save failed: "Could not find the 'auto_refresh_enabled' column").
-- Defaults keep the previous behaviour: no per-user auto-refresh, reassurance (all-clear) emails on.
ALTER TABLE public.user_settings ADD COLUMN IF NOT EXISTS auto_refresh_enabled     boolean NOT NULL DEFAULT false;
ALTER TABLE public.user_settings ADD COLUMN IF NOT EXISTS refresh_interval_minutes integer CHECK (refresh_interval_minutes IS NULL OR refresh_interval_minutes >= 5);
ALTER TABLE public.user_settings ADD COLUMN IF NOT EXISTS reassurance_enabled      boolean NOT NULL DEFAULT true;
ALTER TABLE public.user_settings ADD COLUMN IF NOT EXISTS last_engine_run_at       timestamptz;
NOTIFY pgrst, 'reload schema';
