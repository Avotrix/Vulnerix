"""Tests for support_dates.py: parsing, and the SQL functions on a throw-away PostgreSQL (skipped if none is installed)."""
import json
import os
import sys
import unittest
from datetime import date, timedelta

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path[:0] = [ROOT, os.path.join(ROOT, "tests")]
import support_dates as sd  # noqa: E402
from pg_server import PG, PgServer  # noqa: E402

TODAY = date.today()


def day(n):
    return (TODAY + timedelta(days=n)).isoformat()


def release(name, ends, label=None, extended=None, released="2015-01-01"):
    return {"name": name, "label": label or name, "releaseDate": released, "eoesFrom": extended,
            "isEol": ends if isinstance(ends, bool) else ends < TODAY.isoformat(), "eolFrom": None if isinstance(ends, bool) else ends}


def product(slug, releases, *cpes):
    return {"name": slug, "label": slug.title(), "links": {"html": f"https://endoflife.date/{slug}"}, "releases": releases,
            "identifiers": [{"type": "purl", "id": "pkg:generic/x"}] + [{"type": "cpe", "id": c} for c in cpes]}


PRODUCTS = [
    product("php", [release("8.2", day(-2)), release("8.20", day(900)), release("8.4", day(60)), release("8.5", day(900))], "cpe:2.3:a:php:php"),
    product("nodejs", [release("26", False), release("10", True)], "cpe:2.3:a:nodejs:node.js"),
    product("nginx", [release("1.28", day(-5))], "cpe:2.3:a:f5:nginx"),
    product("chrome", [release("159", day(3), released=day(-30)), release("158", day(-30), released=day(-60))], "cpe:/a:google:chrome"),
    product("oracle-jdk", [release("8", day(-900), extended=day(900))], "cpe:2.3:a:oracle:jdk"),
    product("mssqlserver", [release("13.0", day(-3000), "2016"), release("13.0-sp3", day(-150), "2016 SP3"), release("15.0", day(900), "2019 'Seattle'"),
                            release("14.0", day(-9), "2017"), release("14.0-sp1", day(900), "2017 SP1")], "cpe:2.3:a:microsoft:sql_server"),
    product("windows", [release("10-22h2", day(-400), extended=day(600)), release("10-21h2-e-lts", day(10), extended=day(999)), release("11-24h2-w", day(-70)),
                        release("11-24h2-e", day(300)), release("11-24h2-iot-lts", day(3000))]),
    product("windows-server", [release("2012", day(-900)), release("2012-r2", day(-900)), release("2019", day(900))]),
    product("ubuntu", [release("24.04", day(900))], "cpe:2.3:o:canonical:ubuntu_linux"),
    {**product("sharepoint", [release("2016", day(-100))]), "label": "Microsoft SharePoint", "aliases": ["mssharepoint"]},
    {**product("kuma", [release("1", day(900))]), "label": "Kuma", "aliases": []},
    {**product("veeam-one", [release("12", day(-10))]), "label": "Veeam ONE"},
    product("macos", [release("14", day(-100)), release("15", False)]),
]


def feed(filler=sd.MIN_PRODUCTS, cycles=sd.MIN_CYCLES):
    per = cycles // filler + 1
    fill = [product(f"zz-{i}", [release(str(n), False) for n in range(per)]) for i in range(filler)]
    return json.dumps({"generated_at": "2027-01-01T17:30:00+00:00", "result": PRODUCTS + fill}).encode()


class Parse(unittest.TestCase):
    def test_reads_names_dates_and_open_ended_support(self):
        data_date, d = sd.parse(feed())
        self.assertEqual(data_date, date(2027, 1, 1))
        self.assertIn(("php|php", "php"), d["names"])
        self.assertIn(("google|chrome", "chrome"), d["names"])
        self.assertIn(("nginx|nginx", "nginx"), d["names"], "extra name")
        rows = {r[:2]: r for r in d["cycles"]}
        self.assertEqual(rows["php", "8.2"][5], TODAY - timedelta(days=2))
        self.assertEqual(rows["nodejs", "26"][4:6], (False, None))

    def test_refuses_a_short_or_changed_file(self):
        for body in (feed(filler=10), b"<html>busy</html>", b'{"result": [{"name": "php"}]}', b'{"result": null}', b"[]"):
            with self.assertRaises(sd.FeedError):
                sd.parse(body)

    def test_extra_products(self):
        def lines(d, slug):
            return {r[1]: r[4:6] for r in d["cycles"] if r[0] == slug}
        _, d = sd.parse(feed(), date(2027, 1, 2))
        self.assertIn(("portainer|portainer", "portainer"), d["names"])
        self.assertEqual(lines(d, "portainer")["2.24"], (True, date(2024, 12, 31)))
        self.assertEqual(lines(d, "n8n"), {"1": (False, date(2027, 1, 31)), "2": (False, date(2027, 12, 1)), "3": (False, None)})
        self.assertEqual(lines(d, "uptime-kuma"), {"1": (True, None)})
        self.assertNotIn("3", lines(sd.parse(feed(), date(2027, 9, 1))[1], "n8n"), "a 'supported' nobody checked for months")
        # endoflife.date wins as soon as it has the product, also under another name
        PRODUCTS.append(product("portainer-ce", [release("2.24", True)], "cpe:2.3:a:portainer:portainer"))
        try:
            self.assertEqual(lines(sd.parse(feed())[1], "portainer"), {})
        finally:
            PRODUCTS.pop()

    def test_extra_file_is_complete(self):
        with open(f"{ROOT}/support_extra.json", encoding="utf-8") as f:
            extra = json.load(f)["products"]
        for p in extra:
            with self.subTest(p["name"]):
                self.assertTrue(p["link"].startswith("https://"))
                self.assertLessEqual(date.fromisoformat(p["checked"]), TODAY)
                self.assertEqual(len({c for c, _ in p["releases"]}), len(p["releases"]))
                self.assertTrue(all(n.count(":") == 1 for n in p["names"]))

    def test_cpe_names(self):
        self.assertEqual(sd.cpe_name("cpe:2.3:a:notepad-plus-plus:notepad\\+\\+"), ("notepad-plus-plus", "notepad++"))
        self.assertIsNone(sd.cpe_name("pkg:npm/x"))
        self.assertEqual(sd.name_key(" Palo Alto Networks", "PAN-OS "), "palo_alto_networks|pan_os")


# The few objects of the real database that the migration needs.
BASE = """
CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role BYPASSRLS;
CREATE SCHEMA auth; GRANT USAGE ON SCHEMA auth TO authenticated, service_role;
CREATE FUNCTION auth.jwt() RETURNS jsonb LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('test.jwt', true), '')::jsonb $$;
CREATE TABLE threat_intel_sources (source text PRIMARY KEY, data_date date, row_count integer, updated_at timestamptz, attempted_at timestamptz, last_error text);
CREATE TABLE vendor_product_map (affected_key text, cpe_key text);
CREATE TABLE tech_stack (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), vendor text, product_name text, version text, org_name text, email_id text);
CREATE TABLE agents (id text PRIMARY KEY, os_name text, os_display_version text, os_edition text);
CREATE TABLE asset_software_scan (agent_id text, software_name text, version text, mapped_to text);
ALTER TABLE tech_stack ENABLE ROW LEVEL SECURITY;
CREATE POLICY own ON tech_stack FOR SELECT TO authenticated USING (email_id = auth.jwt() ->> 'email');
GRANT SELECT ON ALL TABLES IN SCHEMA public TO authenticated, service_role;
"""


@unittest.skipUnless(PG, "PostgreSQL server programs not installed")
class Sql(PgServer):
    @classmethod
    def setUpClass(cls):
        super().setUpClass()
        with open(f"{ROOT}/supabase/migrations/20270102000000_support_dates.sql", encoding="utf-8") as f:
            migration = f.read()
        with open(f"{ROOT}/supabase/migrations/20270104000000_support_names.sql", encoding="utf-8") as f:
            migration += f.read()
        with cls.conn.cursor() as cur:
            cur.execute(BASE)
            cur.execute(migration)
            cur.execute(migration)  # running it again is harmless
            cur.execute("INSERT INTO tech_stack (vendor, product_name, version, org_name, email_id) VALUES ('PHP', 'php', '8.2.5', 'A', 'a@x')")
            cls.before = cls.rows("SELECT * FROM tech_stack_support('a@x')")
            cls.stored = sd.store(cur, sd.parse(feed())[1])

    @classmethod
    def rows(cls, sql, *args):
        with cls.conn.cursor() as cur:
            cur.execute(sql, args)
            return cur.fetchall()

    def product(self, vendor, name, version):
        self.rows("DELETE FROM tech_stack WHERE email_id = 't@x' RETURNING 1")
        self.rows("INSERT INTO tech_stack (vendor, product_name, version, org_name, email_id) VALUES (%s, %s, %s, 'T', 't@x') RETURNING 1", vendor, name, version)
        (row,) = self.rows("SELECT status, cycle, extended_until FROM tech_stack_support('t@x')")
        return row[:2] if row[2] is None else row

    def os(self, *args):
        return (self.rows("SELECT status, cycle FROM support_status_os(%s, %s, %s)", *args) or [None])[0]

    def test_shows_nothing_before_the_first_download(self):
        self.assertEqual(self.before, [])
        self.assertGreater(self.stored, sd.MIN_CYCLES)

    def test_tech_stack(self):
        for args, want in {
            ("PHP", "php", "8.2.30"): ("ended", "8.2"),
            ("php", "php", "v8.2"): ("ended", "8.2"),
            ("php", "php", "8.20.1"): ("supported", "8.20"),
            ("php", "php", "8.4.1"): ("soon", "8.4"),
            ("php", "php", "8"): (None, None),
            ("php", "php", ""): (None, None),
            ("php", "php", "8.25"): (None, None),
            ("nodejs", "node.js", "26.1.0"): ("supported", "26"),
            ("nodejs", "node.js", "10.24"): ("ended", "10"),
            ("NGINX", "nginx", "1.28.3"): ("ended", "1.28"),
            ("google", "chrome", "159.0.1"): ("supported", "159"),
            ("google", "chrome", "158.0.1"): ("ended", "158"),
            ("oracle", "jdk", "1.8.0_391"): ("ended", "8", TODAY + timedelta(days=900)),
            ("microsoft", "sql server", "13.0.5026"): ("ended", "13.0-sp3"),
            ("microsoft", "sql server", "2019"): ("supported", "15.0"),
            ("microsoft", "sql server", "14.0.1"): (None, None),
            ("microsoft", "windows_10_22h2", "10.0.19045"): ("ended", "10-22h2", TODAY + timedelta(days=600)),
            ("Microsoft", "Windows 11", "24H2"): (None, None),
            ("Microsoft", "Windows Server 2012 R2", "6.3"): ("ended", "2012-r2"),
            ("microsoft", "windows_server_2019", "10.0.17763"): ("supported", "2019"),
            ("acme", "thing", "1.0"): (None, None),
        }.items():
            with self.subTest(args):
                self.assertEqual(self.product(*args), want)

    def test_uses_names_learned_from_cve_data(self):
        self.rows("INSERT INTO vendor_product_map VALUES ('the_php_group|php', 'php|php') RETURNING 1")
        self.assertEqual(self.product("The PHP Group", "PHP", "8.2.1"), ("ended", "8.2"))

    def test_finds_full_names_and_swapped_fields(self):
        for args, want in {
            ("Microsoft", "SharePoint", "2016"): ("ended", "2016"),
            ("Microsoft", "SharePoint Server", "2016"): ("ended", "2016"),
            ("Microsoft", "Microsoft SharePoint", "2016"): ("ended", "2016"),
            ("Veeam", "ONE", "12.1"): ("ended", "12"),
            ("Veeam", "Veeam ONE", "12.1"): ("ended", "12"),
            ("Kuma", "Kuma", "1.2"): ("supported", "1"),
            ("node.js", "nodejs", "10.1"): ("ended", "10"),   # vendor and product swapped
            ("Uptime", "Kuma", "1.5"): ("ended", "1"),
            ("acme", "Kuma", "1.2"): (None, None),       # someone else's product with the same name
            ("acme", "PHP", "8.2.1"): (None, None),
            ("", "Microsoft SharePoint", "2016"): ("ended", "2016"),
        }.items():
            with self.subTest(args):
                self.assertEqual(self.product(*args), want)

    def test_operating_systems(self):
        for args, want in {
            ("Microsoft Windows 10 Pro", "22H2", "Professional"): ("ended", "10-22h2"),
            ("Microsoft Windows 10 Enterprise LTSC", "21H2", "EnterpriseS"): ("soon", "10-21h2-e-lts"),
            ("Microsoft Windows 11 Pro", "24H2", "Professional"): ("ended", "11-24h2-w"),
            ("Microsoft Windows 11 Enterprise", "24H2", "Enterprise"): ("supported", "11-24h2-e"),
            ("Microsoft Windows 11 IoT Enterprise LTSC", "24H2", "IoTEnterpriseS"): ("supported", "11-24h2-iot-lts"),
            ("Microsoft Windows 11 Pro", None, None): None,
            ("Microsoft Windows Server 2012 R2 Standard", "", "ServerStandard"): ("ended", "2012-r2"),
            ("Microsoft Windows Server 2019 Standard", "1809", "ServerStandard"): ("supported", "2019"),
            ("Ubuntu 24.04.1 LTS", None, None): ("supported", "24.04"),
            ("macOS Sonoma", "14.7.1", None): ("ended", "14"),
            ("SomeOS", "1", None): None,
        }.items():
            with self.subTest(args):
                self.assertEqual(self.os(*args), want)

    def test_programs_on_pcs_but_not_on_linux(self):
        with self.conn.cursor() as cur:
            cur.execute("""INSERT INTO agents VALUES ('w', 'Microsoft Windows 10 Pro', '22H2', 'Professional'), ('l', 'Ubuntu 24.04 LTS', '24.04', NULL);
              INSERT INTO asset_software_scan SELECT a, 'PHP', '8.2.5', 'php:php, acme:php' FROM unnest(ARRAY['w', 'l']) a;
              INSERT INTO asset_software_scan VALUES ('w', 'Other', '8.2.5', NULL)""")
        self.assertEqual(self.rows("SELECT software_name, status FROM asset_software_support('w')"), [("PHP", "ended")])
        self.assertEqual(self.rows("SELECT * FROM asset_software_support('l')"), [])
        self.assertEqual(self.rows("SELECT agent_id, status FROM asset_os_support()"), [("l", "supported"), ("w", "ended")])

    def test_an_account_sees_only_its_own_products(self):
        with self.conn.cursor() as cur:
            cur.execute("SET test.jwt = '{\"email\": \"b@x\"}'; SET ROLE authenticated")
            try:
                cur.execute("SELECT count(*) FROM tech_stack_support()")
                mine = cur.fetchone()[0]
                cur.execute("SELECT count(*) FROM tech_stack_support('a@x')")
                self.assertEqual((mine, cur.fetchone()[0]), (0, 0))
                cur.execute("SET test.jwt = '{\"email\": \"a@x\"}'")
                cur.execute("SELECT status FROM tech_stack_support()")
                self.assertEqual(cur.fetchall(), [("ended",)])
            finally:
                cur.execute("RESET ROLE; RESET test.jwt")


if __name__ == "__main__":
    unittest.main()
