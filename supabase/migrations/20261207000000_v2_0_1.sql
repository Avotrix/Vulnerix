-- 20261207000000_v2_0_1.sql
-- Adds the objects v2.0 used but no migration created, and closes the
-- security gaps found after v2.0. Idempotent: safe to run many times.

------------------------------------------------------------------------------
-- 1. Columns used by the app that no v2.0 migration created
------------------------------------------------------------------------------
-- log_system_event() never sets admin_id, so it must be nullable.
ALTER TABLE public.admin_audit_logs ALTER COLUMN admin_id DROP NOT NULL;

-- Used by Settings, send-notifications and global_scheduler.sh (auto refresh).
ALTER TABLE public.user_settings ADD COLUMN IF NOT EXISTS auto_refresh_enabled boolean DEFAULT false NOT NULL;
ALTER TABLE public.user_settings ADD COLUMN IF NOT EXISTS refresh_interval_minutes integer;
ALTER TABLE public.user_settings ADD COLUMN IF NOT EXISTS last_engine_run_at timestamp with time zone;
ALTER TABLE public.user_settings ADD COLUMN IF NOT EXISTS reassurance_enabled boolean DEFAULT true NOT NULL;

-- Written by send-notifications for every sent advisory.
ALTER TABLE public.sent_notifications ADD COLUMN IF NOT EXISTS recipients text;
ALTER TABLE public.sent_notifications ADD COLUMN IF NOT EXISTS org_name text;

------------------------------------------------------------------------------
-- 2. Admin: clear the sent-notification history of one user (Admin Overview)
------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.admin_clear_sent_notifications(target_email text)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  deleted_count integer;
BEGIN
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'Unauthorized: admin role required';
  END IF;
  IF target_email IS NULL OR length(trim(target_email)) = 0 THEN
    RAISE EXCEPTION 'target_email is required';
  END IF;
  DELETE FROM public.sent_notifications WHERE email_id = target_email;
  GET DIAGNOSTICS deleted_count = ROW_COUNT;
  RETURN deleted_count;
END;
$function$;

------------------------------------------------------------------------------
-- 3. nvd_cves: updated_at trigger and indexes (nvd_fetcher.py makes the same
--    ones; here they exist even when only daily_nvd_extract.py has run)
------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.update_nvd_cves_updated_at()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
BEGIN
    NEW.updated_at = NOW();
    RETURN NEW;
END;
$function$;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'trg_nvd_cves_updated_at') THEN
    CREATE TRIGGER trg_nvd_cves_updated_at BEFORE UPDATE ON public.nvd_cves
      FOR EACH ROW EXECUTE FUNCTION public.update_nvd_cves_updated_at();
  END IF;
END $$;
CREATE INDEX IF NOT EXISTS idx_nvd_cves_severity     ON public.nvd_cves (severity);
CREATE INDEX IF NOT EXISTS idx_nvd_cves_published    ON public.nvd_cves (published);
CREATE INDEX IF NOT EXISTS idx_nvd_cves_cvss_score   ON public.nvd_cves (cvss_score);
CREATE INDEX IF NOT EXISTS idx_nvd_cves_attack_vector ON public.nvd_cves (attack_vector);
-- Incremental matching filters on last_modified.
CREATE INDEX IF NOT EXISTS nvd_lastmod_idx ON public.nvd_cves (last_modified);

------------------------------------------------------------------------------
-- 4. Tech stack hygiene
------------------------------------------------------------------------------
-- Remove only leading/trailing spaces from vendor, product and version.
-- Inner spaces and case stay as typed ("PHP Group" stays "PHP Group").
CREATE OR REPLACE FUNCTION public.trim_tech_stack_fields()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
begin
  new.vendor       := regexp_replace(new.vendor,       '^\s+|\s+$', '', 'g');
  new.product_name := regexp_replace(new.product_name, '^\s+|\s+$', '', 'g');
  new.version      := regexp_replace(new.version,      '^\s+|\s+$', '', 'g');
  return new;
end $function$;
DROP TRIGGER IF EXISTS trg_trim_tech_stack ON public.tech_stack;
CREATE TRIGGER trg_trim_tech_stack BEFORE INSERT OR UPDATE ON public.tech_stack
  FOR EACH ROW EXECUTE FUNCTION public.trim_tech_stack_fields();

-- Editing a stack row's vendor/product/version/email removes its old results
-- at once (the engine rebuilds them on the next run). Delete was already handled.
DROP TRIGGER IF EXISTS trg_cleanup_tech_stack_results_on_update ON public.tech_stack;
CREATE TRIGGER trg_cleanup_tech_stack_results_on_update
  AFTER UPDATE ON public.tech_stack
  FOR EACH ROW
  WHEN (old.email_id IS DISTINCT FROM new.email_id OR old.vendor IS DISTINCT FROM new.vendor
        OR old.product_name IS DISTINCT FROM new.product_name OR old.version IS DISTINCT FROM new.version)
  EXECUTE FUNCTION public.delete_tech_stack_results_on_remove();

------------------------------------------------------------------------------
-- 5. CVE matching for CVEs without CPE (NVD 'affected' block, CNA data)
------------------------------------------------------------------------------
-- Exact vendor|product keys of a CVE's affected block (lower case, spaces/_/- -> _).
CREATE OR REPLACE FUNCTION public.nvd_affected_keys(j jsonb)
 RETURNS text[]
 LANGUAGE sql
 IMMUTABLE PARALLEL SAFE
 SET search_path TO 'public'
AS $function$
  select coalesce(array_agg(distinct
           regexp_replace(lower(btrim(a->>'vendor')),  '[[:space:]_-]+', '_', 'g') || '|' ||
           regexp_replace(lower(btrim(a->>'product')), '[[:space:]_-]+', '_', 'g')), '{}'::text[])
  from jsonb_array_elements(case when jsonb_typeof(j->'cve'->'affected')='array' then j->'cve'->'affected' else '[]'::jsonb end) b,
       jsonb_array_elements(case when jsonb_typeof(b->'affectedData')='array' then b->'affectedData' else '[]'::jsonb end) a
  where a->>'vendor' is not null and a->>'product' is not null
$function$;

CREATE INDEX IF NOT EXISTS nvd_affected_keys_idx ON public.nvd_cves USING gin (public.nvd_affected_keys(raw_json));

-- Candidates for one product: CPE text match OR exact affected key. The engine
-- (cve-engine) applies the version rules.
CREATE OR REPLACE FUNCTION public.match_nvd_cves_v2(p_vendor text, p_product text, p_limit integer DEFAULT 2000, p_since timestamp with time zone DEFAULT NULL::timestamp with time zone)
 RETURNS TABLE(cve_id text, description text, cvss_score numeric, severity text, attack_vector text, last_modified timestamp with time zone,
               reference_url text, cpe_matches jsonb, affected jsonb, cna text, vuln_status text)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'extensions'
AS $function$
  select n.cve_id, n.description, n.cvss_score, n.severity, n.attack_vector, n.last_modified, n.reference_url, n.cpe_matches,
         n.raw_json->'cve'->'affected', n.raw_json->'cve'->>'sourceIdentifier', n.raw_json->'cve'->>'vulnStatus'
  from nvd_cves n
  where ( (public.cpe_text(n.cpe_values) ilike '%' || p_vendor || '%' and public.cpe_text(n.cpe_values) ilike '%' || p_product || '%')
          or public.nvd_affected_keys(n.raw_json) @> array[p_vendor || '|' || p_product] )
    and (p_since is null or n.last_modified >= p_since)
  order by n.last_modified desc nulls last
  limit p_limit;
$function$;

------------------------------------------------------------------------------
-- 6. Security: tables
--    Supabase gives anon/authenticated ALL on new public tables by default, so
--    access is revoked explicitly.
------------------------------------------------------------------------------
-- app_secrets holds ai_enc_key (encrypts users' AI keys). Only SECURITY DEFINER
-- functions and the service role may read it.
REVOKE ALL ON TABLE public.app_secrets FROM anon, authenticated;
ALTER TABLE public.app_secrets ENABLE ROW LEVEL SECURITY;
-- Written and read by edge functions with the service role only.
REVOKE ALL ON TABLE public.ai_remediation_cache FROM anon, authenticated;
REVOKE ALL ON TABLE public.match_watermark      FROM anon, authenticated;
GRANT  ALL ON TABLE public.ai_remediation_cache TO service_role;
GRANT  ALL ON TABLE public.match_watermark      TO service_role;
-- CVE catalogues: read-only for app users (the Python fetchers write as postgres).
REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON TABLE public.nvd_cves     FROM anon, authenticated;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON TABLE public.cert_in_cves FROM anon, authenticated;
GRANT SELECT ON TABLE public.nvd_cves, public.cert_in_cves TO anon, authenticated;

------------------------------------------------------------------------------
-- 7. Security: functions
------------------------------------------------------------------------------
-- Returns a user's DECRYPTED AI key: service role only (ai-remediation).
REVOKE EXECUTE ON FUNCTION public.get_ai_key_full(text, text) FROM PUBLIC, anon, authenticated;
GRANT  EXECUTE ON FUNCTION public.get_ai_key_full(text, text) TO service_role;
-- Writes System Logs rows: service role only (edge functions).
REVOKE EXECUTE ON FUNCTION public.log_system_event(text, text, text, text, text) FROM PUBLIC, anon, authenticated;
GRANT  EXECUTE ON FUNCTION public.log_system_event(text, text, text, text, text) TO service_role;
-- Admin panel functions check is_admin() inside; no anonymous calls.
REVOKE EXECUTE ON FUNCTION public.get_system_metrics() FROM PUBLIC, anon;
GRANT  EXECUTE ON FUNCTION public.get_system_metrics() TO authenticated, service_role;
REVOKE EXECUTE ON FUNCTION public.admin_clear_sent_notifications(text) FROM PUBLIC, anon;
GRANT  EXECUTE ON FUNCTION public.admin_clear_sent_notifications(text) TO authenticated, service_role;
-- Matching RPCs: logged-in users (single-user refresh) and the service role.
REVOKE EXECUTE ON FUNCTION public.match_nvd_cves_v2(text, text, integer, timestamp with time zone) FROM PUBLIC, anon;
GRANT  EXECUTE ON FUNCTION public.match_nvd_cves_v2(text, text, integer, timestamp with time zone) TO authenticated, service_role;
