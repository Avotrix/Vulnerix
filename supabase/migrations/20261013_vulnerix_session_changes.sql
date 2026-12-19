-- 20261013_vulnerix_session_changes.sql  (rewritten for v2.0.1)
-- The v2.0 file was a raw pg_dump extract: plain CREATE TABLE for tables made by
-- 20261007, and psql-only meta-command lines. It failed on every fresh install and
-- rolled back as a whole. This version is idempotent (safe to run many times)
-- and uses plain SQL only.

-- 1. Extension
CREATE EXTENSION IF NOT EXISTS pg_trgm WITH SCHEMA extensions;

-- 2. ai_remediation_cache (AI fix text cache, written by the ai-remediation function)
CREATE TABLE IF NOT EXISTS public.ai_remediation_cache (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    cve_id text NOT NULL,
    installed_version text DEFAULT ''::text NOT NULL,
    provider text NOT NULL,
    model text NOT NULL,
    cfg_updated_at timestamp with time zone,
    remediation text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.ai_remediation_cache'::regclass
                 AND conname = 'ai_remediation_cache_pkey') THEN
    ALTER TABLE ONLY public.ai_remediation_cache ADD CONSTRAINT ai_remediation_cache_pkey PRIMARY KEY (id);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.ai_remediation_cache'::regclass
                 AND conname = 'ai_remediation_cache_cve_id_installed_version_provider_mode_key') THEN
    ALTER TABLE ONLY public.ai_remediation_cache
      ADD CONSTRAINT ai_remediation_cache_cve_id_installed_version_provider_mode_key
      UNIQUE (cve_id, installed_version, provider, model);
  END IF;
END $$;

-- 3. match_watermark (incremental matching)
CREATE TABLE IF NOT EXISTS public.match_watermark (
    id integer DEFAULT 1 NOT NULL,
    last_matched timestamp with time zone DEFAULT now() NOT NULL
);
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.match_watermark'::regclass
                 AND conname = 'match_watermark_pkey') THEN
    ALTER TABLE ONLY public.match_watermark ADD CONSTRAINT match_watermark_pkey PRIMARY KEY (id);
  END IF;
END $$;

-- 4. ai_provider_config: one key per provider (not one per user)
CREATE UNIQUE INDEX IF NOT EXISTS ai_provider_config_email_provider_ux
    ON public.ai_provider_config USING btree (email_id, provider);
DO $$
DECLARE v_dups bigint;
BEGIN
  IF EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.ai_provider_config'::regclass
             AND conname = 'ai_provider_config_email_id_key') THEN
    SELECT count(*) - count(DISTINCT email_id) INTO v_dups FROM public.ai_provider_config;
    IF v_dups > 0 THEN
      RAISE EXCEPTION 'ai_provider_config has % duplicate email_id rows; not dropping ai_provider_config_email_id_key', v_dups;
    END IF;
    ALTER TABLE public.ai_provider_config DROP CONSTRAINT ai_provider_config_email_id_key;
  END IF;
END $$;

-- 5. admin_audit_logs columns used by log_system_event()
ALTER TABLE public.admin_audit_logs ADD COLUMN IF NOT EXISTS source   text;
ALTER TABLE public.admin_audit_logs ADD COLUMN IF NOT EXISTS status   text;
ALTER TABLE public.admin_audit_logs ADD COLUMN IF NOT EXISTS email_id text;
ALTER TABLE public.admin_audit_logs ADD COLUMN IF NOT EXISTS summary  text;
ALTER TABLE public.admin_audit_logs ADD COLUMN IF NOT EXISTS detail   text;

-- 6. Functions. cpe_text first: match_nvd_cves (LANGUAGE sql) is validated at creation.
CREATE OR REPLACE FUNCTION public.cpe_text(val text[])
 RETURNS text
 LANGUAGE sql
 IMMUTABLE
AS $function$ SELECT array_to_string(val, '|') $function$;

-- Older signatures from 20261007 / 20260522 are dropped so they are replaced, not overloaded.
DROP FUNCTION IF EXISTS public.get_ai_key_meta();
DROP FUNCTION IF EXISTS public.match_nvd_cves(text, text, text, integer);

CREATE OR REPLACE FUNCTION public.save_ai_key(p_provider text, p_model text, p_key text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions'
AS $function$
DECLARE v_secret text; v_uid uuid := auth.uid(); v_email text := auth.jwt() ->> 'email';
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'not authenticated'; END IF;
  SELECT v INTO v_secret FROM public.app_secrets WHERE k='ai_enc_key';
  INSERT INTO public.ai_provider_config (user_id, email_id, provider, model, api_key_enc, updated_at)
  VALUES (v_uid, v_email, COALESCE(p_provider,'groq'), COALESCE(p_model,'qwen/qwen3.8-27b'),
          extensions.pgp_sym_encrypt(p_key, v_secret), now())
  ON CONFLICT (email_id, provider) DO UPDATE
    SET model=EXCLUDED.model, api_key_enc=EXCLUDED.api_key_enc, updated_at=now();
END; $function$;

-- v2.0.1 fix: columns are qualified (c.provider). The v2.0 version failed on
-- every call with "column reference provider is ambiguous" (Settings page AI key info).
CREATE OR REPLACE FUNCTION public.get_ai_key_meta(p_provider text)
 RETURNS TABLE(provider text, model text, last4 text, is_set boolean)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions'
AS $function$
DECLARE v_secret text; v_uid uuid := auth.uid(); v_plain text; r public.ai_provider_config%ROWTYPE;
BEGIN
  IF v_uid IS NULL THEN RETURN; END IF;
  SELECT c.* INTO r FROM public.ai_provider_config c WHERE c.user_id = v_uid AND c.provider = p_provider;
  IF NOT FOUND THEN RETURN QUERY SELECT p_provider, NULL::text, NULL::text, false; RETURN; END IF;
  SELECT s.v INTO v_secret FROM public.app_secrets s WHERE s.k = 'ai_enc_key';
  BEGIN v_plain := extensions.pgp_sym_decrypt(r.api_key_enc, v_secret); EXCEPTION WHEN OTHERS THEN v_plain := NULL; END;
  RETURN QUERY SELECT r.provider, r.model,
    CASE WHEN v_plain IS NOT NULL AND length(v_plain) >= 4 THEN right(v_plain, 4) ELSE NULL END,
    (r.api_key_enc IS NOT NULL);
END; $function$;

CREATE OR REPLACE FUNCTION public.get_ai_key_full(p_email text, p_provider text)
 RETURNS TABLE(provider text, model text, api_key text)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions'
AS $function$
DECLARE v_secret text; r public.ai_provider_config%ROWTYPE;
BEGIN
  SELECT * INTO r FROM public.ai_provider_config WHERE ai_provider_config.email_id=p_email AND ai_provider_config.provider=p_provider;
  IF NOT FOUND THEN
    SELECT * INTO r FROM public.ai_provider_config WHERE ai_provider_config.email_id=p_email ORDER BY updated_at DESC LIMIT 1;
  END IF;
  IF NOT FOUND THEN RETURN; END IF;
  SELECT v INTO v_secret FROM public.app_secrets WHERE k='ai_enc_key';
  provider := r.provider; model := r.model; api_key := extensions.pgp_sym_decrypt(r.api_key_enc, v_secret);
  RETURN NEXT;
END; $function$;

CREATE OR REPLACE FUNCTION public.delete_ai_key(p_provider text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v_uid uuid := auth.uid();
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'not authenticated'; END IF;
  DELETE FROM public.ai_provider_config WHERE user_id=v_uid AND provider=p_provider;
END; $function$;

CREATE OR REPLACE FUNCTION public.list_ai_providers()
 RETURNS TABLE(provider text, model text, last4 text)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions'
AS $function$
DECLARE v_secret text; v_uid uuid := auth.uid(); rec record; v_plain text;
BEGIN
  IF v_uid IS NULL THEN RETURN; END IF;
  SELECT v INTO v_secret FROM public.app_secrets WHERE k='ai_enc_key';
  FOR rec IN SELECT * FROM public.ai_provider_config WHERE user_id=v_uid LOOP
    BEGIN v_plain := extensions.pgp_sym_decrypt(rec.api_key_enc, v_secret); EXCEPTION WHEN OTHERS THEN v_plain := NULL; END;
    provider := rec.provider; model := rec.model;
    last4 := CASE WHEN v_plain IS NOT NULL AND length(v_plain)>=4 THEN right(v_plain,4) ELSE NULL END;
    RETURN NEXT;
  END LOOP;
END; $function$;

CREATE OR REPLACE FUNCTION public.log_system_event(p_source text, p_status text, p_email text, p_summary text, p_detail text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  INSERT INTO public.admin_audit_logs (source, status, email_id, summary, detail, action_performed, page_affected, created_at)
  VALUES (p_source, p_status, p_email, p_summary, p_detail, COALESCE(p_source,'system'), 'system', now());
  DELETE FROM public.admin_audit_logs WHERE created_at < now() - interval '30 days' AND source IS NOT NULL;
END; $function$;

CREATE OR REPLACE FUNCTION public.match_nvd_cves(p_vendor text, p_product text, p_version text DEFAULT NULL::text, p_limit integer DEFAULT 50, p_since timestamp with time zone DEFAULT NULL::timestamp with time zone)
 RETURNS TABLE(cve_id text, description text, cvss_score numeric, severity text, attack_vector text, last_modified timestamp with time zone, reference_url text, cpe_matches jsonb)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'extensions'
AS $function$
    SELECT cve_id, description, cvss_score, severity, attack_vector, last_modified, reference_url, cpe_matches
    FROM nvd_cves
    WHERE public.cpe_text(cpe_values) ILIKE '%' || p_vendor || '%'
      AND public.cpe_text(cpe_values) ILIKE '%' || p_product || '%'
      AND (p_since IS NULL OR last_modified >= p_since)
    ORDER BY last_modified DESC NULLS LAST
    LIMIT p_limit;
$function$;

-- 7. Trigram index used by match_nvd_cves / match_nvd_cves_v2 
CREATE INDEX IF NOT EXISTS nvd_cpe_trgm_idx
    ON public.nvd_cves USING gin (public.cpe_text(cpe_values) extensions.gin_trgm_ops);

-- Grants and RLS for these objects are set in 20261207000000_v2_0_1.sql.
