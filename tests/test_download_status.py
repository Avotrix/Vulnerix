"""The failed-download warning: what the NVD job reports, how a run is recorded, and the SQL on a throw-away
PostgreSQL (skipped if none is installed)."""
import os
import subprocess
import sys
import unittest
from datetime import datetime, timedelta, timezone
from unittest import mock

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path[:0] = [ROOT, os.path.join(ROOT, "tests")]
import daily_nvd_extract as nvd  # noqa: E402
import download_status as ds  # noqa: E402
from pg_server import PG, PgServer  # noqa: E402

NOW = datetime(2027, 1, 20, tzinfo=timezone.utc)


class Answer:
    def __init__(self, status=200, body=None, headers=None):
        self.status_code, self.body, self.headers, self.text = status, body, headers or {}, "text"

    def json(self):
        if self.body is None:
            raise ValueError("no JSON")
        return self.body


class Nvd(unittest.TestCase):
    def setUp(self):
        p = mock.patch.object(nvd.time, "sleep")
        p.start()
        self.addCleanup(p.stop)

    def get(self, *answers):
        with mock.patch.object(nvd.requests, "get", side_effect=list(answers)):
            return nvd._get_with_retry("key", {})

    def test_answers_that_are_not_cve_data_are_errors(self):
        for answer, text in (
            (Answer(404, headers={"message": "Invalid apiKey."}), "Invalid apiKey"),
            (Answer(403), "NVD_API_KEY"),
            (Answer(200), "not CVE data"),
            (Answer(200, {"error": "x"}), "not CVE data"),
        ):
            with self.subTest(text), self.assertRaisesRegex(RuntimeError, text):
                self.get(answer)
        with self.assertRaisesRegex(RuntimeError, "HTTP 503"):
            self.get(*[Answer(503)] * (nvd.MAX_RETRIES + 1))

    def test_no_connection_is_told_in_plain_words(self):
        e = nvd.requests.exceptions
        for error, text in ((e.ConnectTimeout("HTTPSConnectionPool(...)"), r"\(no answer in time\)"), (e.SSLError("x"), r"\(no connection\)")):
            with self.subTest(text), self.assertRaisesRegex(RuntimeError, text):
                self.get(*[error] * (nvd.MAX_RETRIES + 1))

    def test_a_download_cut_short_is_an_error(self):
        pages = [{"totalResults": 5, "vulnerabilities": [{"cve": {"id": "CVE-1"}}]}, {"totalResults": 5, "vulnerabilities": []}]
        with mock.patch.object(nvd, "_get_with_retry", side_effect=pages), mock.patch.object(nvd, "upsert_rows", return_value=1), \
                self.assertRaisesRegex(RuntimeError, "only 1 of 5"):
            nvd.fetch_and_store_window(None, "key", "pub", NOW - timedelta(days=5), NOW, set())

    def check(self, expected, counts, start_year=2026):
        with mock.patch.object(nvd, "_get_with_retry", return_value={"totalResults": expected}), \
                mock.patch.object(nvd, "count_published", side_effect=counts), \
                mock.patch.object(nvd, "fetch_and_store_window", return_value=9) as again:
            return nvd.check_recent(None, "key", start_year, NOW), again.call_count

    def test_count_is_compared_with_nvd(self):
        self.assertEqual(self.check(4000, [4000]), (0, 0))
        self.assertEqual(self.check(4000, [4010]), (0, 0))
        self.assertEqual(self.check(4000, [3000, 4000]), (9, 1), "missing CVEs are downloaded again")
        with self.assertRaisesRegex(RuntimeError, "1000 of the 4000"):
            self.check(4000, [3000, 3000])
        with self.assertRaisesRegex(RuntimeError, "no CVEs at all"):
            self.check(0, [3000])

    def test_first_days_of_the_first_year_are_not_checked(self):
        with mock.patch.object(nvd, "_get_with_retry") as get:
            self.assertEqual(nvd.check_recent(None, "key", 2027, datetime(2027, 1, 3, tzinfo=timezone.utc)), 0)
        get.assert_not_called()


class RunJob(unittest.TestCase):
    def run_job(self, job):
        with mock.patch.object(ds, "record") as record:
            code = ds.run("nvd", job)
        return code, [c.args[1] for c in record.call_args_list]

    def test_results(self):
        def fail(e):
            def job():
                raise e
            return job
        self.assertEqual(self.run_job(lambda: []), (0, [None]))
        self.assertEqual(self.run_job(lambda: ["a.", "b."]), (1, ["a. b."]))
        self.assertEqual(self.run_job(lambda: None), (0, []))
        self.assertEqual(self.run_job(fail(RuntimeError("down"))), (1, ["down"]))
        self.assertEqual(self.run_job(fail(SystemExit("no key"))), (1, ["no key"]))
        self.assertEqual(self.run_job(fail(SystemExit(1)))[0], 1)
        with self.assertRaises(SystemExit):
            self.run_job(fail(SystemExit(0)))

    def test_recording_never_breaks_the_job(self):
        with mock.patch.object(ds, "connect", side_effect=OSError("database down")):
            self.assertEqual(ds.run("nvd", lambda: []), 0)


# The few objects of the real database that the migration needs.
ROLES = "CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role BYPASSRLS;"
BASE = """
DROP SCHEMA IF EXISTS public, auth CASCADE; CREATE SCHEMA public; CREATE SCHEMA auth;
GRANT USAGE ON SCHEMA public, auth TO authenticated, service_role;
CREATE FUNCTION auth.jwt() RETURNS jsonb LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('test.jwt', true), '')::jsonb $$;
CREATE TABLE auth.users (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), email varchar(255));
CREATE TABLE user_roles (user_id uuid, role text);
CREATE TABLE admin_settings (settings jsonb);
CREATE TABLE logged (source text, detail text);
CREATE FUNCTION is_admin() RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT coalesce(auth.jwt() ->> 'admin', '') = 'yes' $$;
CREATE FUNCTION log_system_event(text, text, text, text, text) RETURNS void LANGUAGE sql AS $$ INSERT INTO logged VALUES ($1, $5) $$;
GRANT SELECT ON admin_settings TO authenticated, service_role;
INSERT INTO admin_settings VALUES ('{}');
"""


@unittest.skipUnless(PG, "PostgreSQL server programs not installed")
class Sql(PgServer):
    @classmethod
    def setUpClass(cls):
        super().setUpClass()
        with cls.conn.cursor() as cur:
            cur.execute(ROLES)

    def setUp(self):
        with open(f"{ROOT}/supabase/migrations/20270103000000_download_status.sql", encoding="utf-8") as f:
            migration = f.read()
        self.sql("RESET ROLE; RESET test.jwt")
        self.sql(BASE)
        self.sql(migration)
        self.sql(migration)  # running it again is harmless

    def sql(self, text, *args):
        with self.conn.cursor() as cur:
            cur.execute(text, args or None)
            return cur.fetchall() if cur.description else None

    def record(self, source, problem=None):
        import psycopg2
        with mock.patch.object(ds, "connect", lambda: psycopg2.connect(host=self.dir, user="postgres", dbname="postgres")):
            ds.record(source, problem)

    def states(self):
        return dict(self.sql("SELECT source, state FROM download_health()"))

    def claim(self):
        return self.sql("SELECT source, state FROM claim_download_alerts()")

    def add_admin(self):
        self.sql("WITH u AS (INSERT INTO auth.users (email) VALUES ('admin@x.test'), ('user@x.test') RETURNING id, email) "
                 "INSERT INTO user_roles SELECT id, CASE email WHEN 'admin@x.test' THEN 'admin' ELSE 'user' END FROM u")

    def later(self, span):
        """Move everything recorded so far into the past."""
        self.sql("UPDATE download_status SET finished_at = finished_at - %s::interval, ok_at = ok_at - %s::interval, "
                 "alerted_at = alerted_at - %s::interval, watched_since = watched_since - %s::interval", *[span] * 4)

    def test_failure_is_shown_mailed_once_a_week_and_cleared(self):
        self.add_admin()
        self.assertEqual(self.states(), {"nvd": "ok", "cert_in": "ok"}, "nothing to report right after the upgrade")
        self.record("nvd")
        self.record("nvd", "NVD could not be reached")
        self.assertEqual(self.states(), {"nvd": "failed", "cert_in": "ok"})
        self.assertEqual(self.sql("SELECT * FROM logged"), [("nvd_daily", "NVD could not be reached")])
        self.assertEqual(self.sql("SELECT recipients FROM claim_download_alerts()"), [(["admin@x.test"],)])
        self.record("nvd", "still down")
        self.assertEqual(self.claim(), [])
        self.later("8 days")
        self.sql("UPDATE download_status SET watched_since = now() WHERE source = 'cert_in'")
        self.assertEqual(self.claim(), [("nvd", "failed")])
        self.record("nvd")
        self.assertEqual(self.states()["nvd"], "ok")
        self.record("nvd", "down again")
        self.assertEqual(self.claim(), [("nvd", "failed")], "a new problem gets a new mail")

    def test_a_download_that_stops_running_is_reported(self):
        self.add_admin()
        self.record("nvd")
        self.later("48 hours")
        self.assertEqual(set(self.states().values()), {"ok"})
        self.later("2 hours")
        self.assertEqual(self.claim(), [("nvd", "overdue"), ("cert_in", "overdue")])
        self.assertEqual(self.claim(), [])

    def test_schedule_and_switched_off_sources(self):
        self.record("nvd")
        self.record("cert_in")
        self.later("3 days")
        self.sql("""UPDATE admin_settings SET settings = '{"nvdFetchFrequency": "weekly", "certInSourceEnabled": false}'""")
        self.assertEqual(self.states(), {"nvd": "ok", "cert_in": "off"})
        self.later("5 days 3 hours")
        self.assertEqual(self.states(), {"nvd": "ok", "cert_in": "off"}, "counted from the change of the schedule")
        self.sql("""UPDATE admin_settings SET settings = '{"nvdFetchFrequency": "daily"}'""")
        self.assertEqual(self.states(), {"nvd": "ok", "cert_in": "ok"}, "a new schedule starts fresh")
        self.later("50 hours")
        self.sql("UPDATE admin_settings SET settings = settings || '{\"other\": 1}'")
        self.assertEqual(self.states(), {"nvd": "overdue", "cert_in": "overdue"}, "other settings change nothing")

    def test_only_admins_see_it_and_only_the_server_claims(self):
        import psycopg2
        self.sql("SET test.jwt = '{\"admin\": \"no\"}'; SET ROLE authenticated")
        self.assertEqual(self.states(), {})
        self.sql("SET test.jwt = '{\"admin\": \"yes\"}'")
        self.assertEqual(len(self.states()), 2)
        with self.assertRaises(psycopg2.errors.InsufficientPrivilege):
            self.claim()
        with self.assertRaises(psycopg2.errors.InsufficientPrivilege):
            self.sql("UPDATE download_status SET problem = NULL")


if __name__ == "__main__":
    unittest.main()
