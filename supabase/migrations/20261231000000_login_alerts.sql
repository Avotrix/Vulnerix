-- An email to the account owner at every sign-in (edge function login-alert).
-- The database records the sign-in itself, so it does not depend on the web app: a sign-in made straight
-- against the API is reported too. The web app asks for the mail at once; the scheduler (every 5 minutes)
-- sends whatever is left.

CREATE TABLE IF NOT EXISTS public.login_alerts (
  session_id   uuid PRIMARY KEY,
  user_id      uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  ip           inet,
  user_agent   text,
  signed_in_at timestamptz NOT NULL DEFAULT now(),
  attempts     integer NOT NULL DEFAULT 0,
  claimed_at   timestamptz,
  sent_at      timestamptz
);
CREATE INDEX IF NOT EXISTS login_alerts_unsent ON public.login_alerts (signed_in_at) WHERE sent_at IS NULL;
ALTER TABLE public.login_alerts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.login_alerts FROM anon, authenticated;
GRANT ALL ON public.login_alerts TO service_role;

CREATE OR REPLACE FUNCTION public.vx_record_login() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  INSERT INTO login_alerts (session_id, user_id, ip, user_agent)
    VALUES (NEW.id, NEW.user_id, NEW.ip, left(NEW.user_agent, 500))
    ON CONFLICT (session_id) DO NOTHING;
  RETURN NEW;
EXCEPTION WHEN OTHERS THEN
  RAISE WARNING 'sign-in alert not recorded: %', SQLERRM;
  RETURN NEW;            -- never block a sign-in because of the alert
END $$;
REVOKE ALL ON FUNCTION public.vx_record_login() FROM PUBLIC, anon, authenticated;

DO $$
BEGIN
  DROP TRIGGER IF EXISTS vx_record_login_trg ON auth.sessions;
  CREATE TRIGGER vx_record_login_trg AFTER INSERT ON auth.sessions
    FOR EACH ROW EXECUTE FUNCTION public.vx_record_login();
EXCEPTION WHEN insufficient_privilege THEN
  RAISE NOTICE 'sign-in alert trigger not created (no privilege on auth.sessions): no sign-in mails will be sent';
END $$;

-- IP address -> place, from the free DB-IP City Lite file (ip_locations.py loads it once a month).
-- It has millions of ranges, so they are packed: one row holds up to 1024 of them, sorted. An entry is
-- the first address of a range (4 bytes, or the first 8 bytes for IPv6) and a 4-byte id in ip_location_names.
CREATE TABLE IF NOT EXISTS public.ip_location_names (
  id integer PRIMARY KEY,
  country text NOT NULL,
  region text NOT NULL,
  city text NOT NULL
);
CREATE TABLE IF NOT EXISTS public.ip_location_blocks (
  family smallint NOT NULL,
  first_ip bytea NOT NULL,
  entries bytea NOT NULL,
  PRIMARY KEY (family, first_ip)
);
ALTER TABLE public.ip_location_names ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ip_location_blocks ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.ip_location_names, public.ip_location_blocks FROM anon, authenticated;
GRANT ALL ON public.ip_location_names, public.ip_location_blocks TO service_role;

CREATE OR REPLACE FUNCTION public.ip_location(p_ip inet)
RETURNS TABLE (country text, region text, city text)
LANGUAGE plpgsql STABLE SET search_path = public AS $$
DECLARE
  v_family smallint := family(p_ip);
  v_len integer := CASE family(p_ip) WHEN 4 THEN 4 ELSE 8 END;   -- address bytes in an entry
  v_key bytea := substring(inet_send(p_ip) FROM 5 FOR CASE family(p_ip) WHEN 4 THEN 4 ELSE 8 END);
  v_block bytea; v_lo integer := 0; v_hi integer; v_mid integer; v_at integer;
BEGIN
  SELECT b.entries INTO v_block FROM ip_location_blocks b
    WHERE b.family = v_family AND b.first_ip <= v_key ORDER BY b.first_ip DESC LIMIT 1;
  IF v_block IS NULL THEN RETURN; END IF;
  v_hi := length(v_block) / (v_len + 4) - 1;
  WHILE v_lo < v_hi LOOP      -- last entry that starts at or before the address
    v_mid := (v_lo + v_hi + 1) / 2;
    IF substring(v_block FROM v_mid * (v_len + 4) + 1 FOR v_len) <= v_key THEN v_lo := v_mid; ELSE v_hi := v_mid - 1; END IF;
  END LOOP;
  v_at := v_lo * (v_len + 4) + v_len;
  RETURN QUERY SELECT n.country, n.region, n.city FROM ip_location_names n
    WHERE n.id = (get_byte(v_block, v_at) << 24) | (get_byte(v_block, v_at + 1) << 16)
               | (get_byte(v_block, v_at + 2) << 8) | get_byte(v_block, v_at + 3);
END $$;
REVOKE ALL ON FUNCTION public.ip_location(inet) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ip_location(inet) TO service_role;

-- Hands out sign-ins whose mail is still to be sent, each to one caller only. p_user: only that account
-- (web app, right after the sign-in); NULL: everyone (scheduler). A failed mail is tried again after
-- 4, 16, 36 ... minutes, for one day. Records are deleted after 90 days.
CREATE OR REPLACE FUNCTION public.claim_login_alerts(p_user uuid DEFAULT NULL)
RETURNS TABLE (session_id uuid, email text, ip text, user_agent text, signed_in_at timestamptz, attempts integer,
               country text, region text, city text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF p_user IS NULL THEN DELETE FROM login_alerts a WHERE a.signed_in_at < now() - interval '90 days'; END IF;
  RETURN QUERY
  WITH due AS (
    SELECT a.session_id AS sid FROM login_alerts a
    WHERE a.sent_at IS NULL AND a.signed_in_at > now() - interval '1 day'
      AND (a.claimed_at IS NULL OR a.claimed_at < now() - make_interval(mins => 4 * a.attempts * a.attempts))
      -- the scheduler leaves the newest ones to the web app and to login-otp, which drops its password check
      AND (a.user_id = p_user OR (p_user IS NULL AND a.signed_in_at < now() - interval '1 minute'))
    ORDER BY a.signed_in_at LIMIT 20 FOR UPDATE SKIP LOCKED
  ), claimed AS (
    UPDATE login_alerts a SET claimed_at = now(), attempts = a.attempts + 1 FROM due WHERE a.session_id = due.sid RETURNING a.*
  )
  SELECT c.session_id, u.email::text, host(c.ip), c.user_agent, c.signed_in_at, c.attempts, l.country, l.region, l.city
  FROM claimed c JOIN auth.users u ON u.id = c.user_id LEFT JOIN LATERAL ip_location(c.ip) l ON true;
END $$;
REVOKE ALL ON FUNCTION public.claim_login_alerts(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_login_alerts(uuid) TO service_role;
