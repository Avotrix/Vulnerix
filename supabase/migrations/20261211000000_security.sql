-- 20261211000000_security.sql
-- Security hardening (idempotent):
--   1. match results are written only by the CVE engine (service role); users can read, not write;
--   2. the email address of an account can never be changed through the API;
--   3. links in website form rows (demo_requests, contact_messages) are broken on save;
--   4. account lookup (check_user_exists) and role lookup (has_role) are not open to the public.
-- 1. Results are written only by the CVE engine (service role). Users may read, not write.
DROP POLICY IF EXISTS "Users can insert own org results" ON public.tech_stack_results;
DROP POLICY IF EXISTS "Users can update own org results" ON public.tech_stack_results;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.tech_stack_results FROM anon, authenticated;

-- 2. The email address of an account can never be changed through the API.
CREATE OR REPLACE FUNCTION public.vx_block_email_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF current_user NOT IN ('postgres', 'supabase_admin')
     AND (NEW.email IS DISTINCT FROM OLD.email
          OR (COALESCE(NEW.email_change, '') <> '' AND NEW.email_change IS DISTINCT FROM OLD.email_change)) THEN
    RAISE EXCEPTION 'Email address cannot be changed';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS vx_block_email_change ON auth.users;
CREATE TRIGGER vx_block_email_change BEFORE UPDATE ON auth.users
  FOR EACH ROW EXECUTE FUNCTION public.vx_block_email_change();

-- 3. Website form rows: links are broken on save so nothing is clickable (email columns kept as typed).
CREATE OR REPLACE FUNCTION public.vx_defang(t text) RETURNS text LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE WHEN t IS NULL THEN NULL ELSE
    regexp_replace(regexp_replace(regexp_replace(regexp_replace(t,
      '[<>]', '', 'g'),
      '(h)(t)(t)(p)(s?)://', 'hxxp\5://', 'gi'),
      'www\.', 'www[.]', 'gi'),
      '([a-z0-9-]+)\.(com|net|org|in|io|co|info|biz|xyz|app|dev|me|ru|cn|top|site|online|link|ly)\M', '\1[.]\2', 'gi')
  END $$;
CREATE OR REPLACE FUNCTION public.vx_defang_row() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE j jsonb := to_jsonb(NEW); k text; v jsonb;
BEGIN
  FOR k, v IN SELECT * FROM jsonb_each(j) LOOP
    IF jsonb_typeof(v) = 'string' AND k NOT ILIKE '%email%' AND k NOT IN ('id', 'status', 'user_id') THEN
      j := jsonb_set(j, ARRAY[k], to_jsonb(public.vx_defang(v #>> '{}')));
    END IF;
  END LOOP;
  NEW := jsonb_populate_record(NEW, j);
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS vx_defang_demo ON public.demo_requests;
CREATE TRIGGER vx_defang_demo BEFORE INSERT OR UPDATE ON public.demo_requests FOR EACH ROW EXECUTE FUNCTION public.vx_defang_row();
DROP TRIGGER IF EXISTS vx_defang_contact ON public.contact_messages;
CREATE TRIGGER vx_defang_contact BEFORE INSERT OR UPDATE ON public.contact_messages FOR EACH ROW EXECUTE FUNCTION public.vx_defang_row();

-- 4. No account / role lookup without login.
REVOKE EXECUTE ON FUNCTION public.check_user_exists(text) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.has_role(uuid, public.app_role) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.has_role(uuid, public.app_role) TO authenticated, service_role;
