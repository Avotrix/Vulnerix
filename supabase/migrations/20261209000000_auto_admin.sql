-- 20261209000000_auto_admin.sql
-- The first admin is created automatically: when the user with the email saved
-- as admin_email (ADMIN_EMAIL in .env, written by setup_db.py) signs up and is
-- confirmed, that user gets the admin role. Only while NO admin exists yet, so a
-- later signup can never take admin rights. No cron, no polling. Idempotent.

CREATE TABLE IF NOT EXISTS public.vulnerix_config (
    k text PRIMARY KEY,
    v text,
    updated_at timestamptz NOT NULL DEFAULT now()
);
REVOKE ALL ON TABLE public.vulnerix_config FROM anon, authenticated;
GRANT ALL ON TABLE public.vulnerix_config TO service_role;
ALTER TABLE public.vulnerix_config ENABLE ROW LEVEL SECURITY;

CREATE OR REPLACE FUNCTION public.vulnerix_auto_admin()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v_admin text;
BEGIN
  IF NEW.email IS NULL OR NEW.email_confirmed_at IS NULL THEN
    RETURN NEW;
  END IF;
  SELECT lower(v) INTO v_admin FROM public.vulnerix_config WHERE k = 'admin_email';
  IF v_admin IS NULL OR v_admin = '' OR lower(NEW.email) <> v_admin THEN
    RETURN NEW;
  END IF;
  IF EXISTS (SELECT 1 FROM public.user_roles WHERE role = 'admin') THEN
    RETURN NEW;          -- an admin already exists: never grant automatically again
  END IF;
  INSERT INTO public.user_roles (user_id, role) VALUES (NEW.id, 'admin') ON CONFLICT (user_id, role) DO NOTHING;
  RETURN NEW;
EXCEPTION WHEN OTHERS THEN
  RETURN NEW;            -- never block a signup because of this helper
END;
$function$;
REVOKE EXECUTE ON FUNCTION public.vulnerix_auto_admin() FROM PUBLIC, anon, authenticated;

-- Trigger on auth.users. If this database role may not create triggers there,
-- the migration still succeeds and setup_db.py --admin-only remains the way.
DO $$
BEGIN
  DROP TRIGGER IF EXISTS vulnerix_auto_admin_trg ON auth.users;
  CREATE TRIGGER vulnerix_auto_admin_trg
    AFTER INSERT OR UPDATE OF email_confirmed_at ON auth.users
    FOR EACH ROW EXECUTE FUNCTION public.vulnerix_auto_admin();
EXCEPTION WHEN insufficient_privilege THEN
  RAISE NOTICE 'auto admin trigger not created (no privilege on auth.users); use setup_db.py --admin-only';
END $$;
