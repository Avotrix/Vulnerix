"""Tests for the missing Windows and macOS updates (SQL), on a throw-away PostgreSQL (skipped if none is installed)."""
import json
import os
import sys
import unittest
from datetime import date, timedelta

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path[:0] = [ROOT, os.path.join(ROOT, "tests")]
import download_status  # noqa: E402
from pg_server import PG, PgServer  # noqa: E402

BASE = """
CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role BYPASSRLS;
CREATE TABLE threat_intel_sources (source text PRIMARY KEY, data_date date, row_count integer, updated_at timestamptz, attempted_at timestamptz, last_error text);
CREATE TABLE cve_threat_intel (cve_id text PRIMARY KEY, kev boolean NOT NULL DEFAULT false, kev_ransomware boolean NOT NULL DEFAULT false);
CREATE TABLE nvd_cves (cve_id text PRIMARY KEY, description text, severity text, cvss_score numeric, vulnerability_status text,
                       published timestamptz, raw_json jsonb, updated_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE agents (id text PRIMARY KEY, status text DEFAULT 'active', os_name text, os_build text, os_display_version text, os_edition text);
ALTER TABLE agents ENABLE ROW LEVEL SECURITY;
CREATE POLICY visible ON agents FOR SELECT TO authenticated USING (id NOT LIKE 'hidden%');
GRANT SELECT ON ALL TABLES IN SCHEMA public TO authenticated, service_role;
"""
W11 = "Microsoft Windows 11 Pro"
ENT = "Microsoft Windows 11 Enterprise"
SRV25 = "Microsoft Windows Server 2025 Standard"


def affected(vendor, product, *fixed):
    return {"vendor": vendor, "product": product, "versions": [{"version": "0", "status": "affected", "lessThan": f} for f in fixed]}


def win(build, product="Windows 11 Version 24H2"):
    return affected("Microsoft", product, f"10.0.{build}")


@unittest.skipUnless(PG, "PostgreSQL server programs not installed")
class OsUpdates(PgServer):
    @classmethod
    def setUpClass(cls):
        super().setUpClass()
        migration = ""
        for name in ("20270105000000_os_updates", "20270106000000_os_updates_fixes"):
            with open(f"{ROOT}/supabase/migrations/{name}.sql", encoding="utf-8") as f:
                migration += f.read()
        with cls.conn.cursor() as cur:
            cur.execute(BASE)
            cur.execute(migration)
            cur.execute(migration)  # running it again is harmless

    def setUp(self):
        self.n = 0
        self.sql("TRUNCATE agents, nvd_cves, cve_threat_intel, os_update_cves, os_updates; "
                 "UPDATE threat_intel_sources SET updated_at = NULL")

    def sql(self, sql, *args):
        with self.conn.cursor() as cur:
            cur.execute(sql, args or None)
            return cur.fetchall() if cur.description else None

    def cve(self, days_ago, *products, count=1, status="Analyzed"):
        """count CVEs published days_ago, each fixed in the given products."""
        ids = []
        for _ in range(count):
            self.n += 1
            ids.append(f"CVE-2026-{self.n:05}")
            self.sql("INSERT INTO nvd_cves VALUES (%s, 'text', 'HIGH', 7.8, %s, %s, %s)", ids[-1], status,
                     date.today() - timedelta(days=days_ago), json.dumps({"cve": {"affected": [{"source": "x", "affectedData": list(products)}]}}))
        return ids

    def refresh(self):
        return self.sql("SELECT refresh_os_updates()")[0][0]

    def pc(self, name, build, release=None, edition=None, full=False):
        self.sql("DELETE FROM agents WHERE id = 'pc'")
        self.sql("INSERT INTO agents (id, os_name, os_build, os_display_version, os_edition) VALUES ('pc', %s, %s, %s, %s)", name, build, release, edition)
        rows = self.sql("SELECT status, reason, latest, current_date - since, cves, exploited FROM asset_os_updates() WHERE agent_id = 'pc'")
        if not rows:
            return None
        return rows[0] if full else rows[0][1] or rows[0][0]

    def three_months(self):
        self.cve(70, win("26100.7000"), count=6)
        self.cve(40, win("26100.7171"), count=6)
        self.cve(5, win("26100.7623"), count=6)
        self.refresh()

    def test_versions(self):
        for text, want in {"26100.7171": [26100, 7171], "10.0.26100.7171": [26100, 7171], "15.5": [15, 5, 0, 0], "26.3.1 (a)": [26, 3, 1, 1], "26": [26, 0, 0, 0],
                           "26100": None, "6.3.9600.22968": None, "": None, None: None, "24F74": None, "6.8.0-31-generic": None}.items():
            with self.subTest(text):
                self.assertEqual(self.sql("SELECT os_update_version(%s)", text)[0][0], want)

    def test_windows_labels(self):
        self.three_months()
        self.assertEqual(self.pc(W11, "26100.7623", full=True), ("up_to_date", None, "26100.7623", None, 0, 0))
        self.assertEqual(self.pc(W11, "26100.7700"), "up_to_date", "optional preview update")
        self.assertEqual(self.pc(W11, "26100.7171", full=True), ("available", None, "26100.7623", 5, 6, 0))
        self.assertEqual(self.pc(W11, "26100.7100", full=True), ("overdue", None, "26100.7623", 40, 12, 0))
        self.assertEqual(self.pc(W11, "26100.900", full=True)[4], 18, "compared as numbers, not as text")

    def test_overdue_starts_on_day_14(self):
        self.cve(13, win("26100.7000"))
        self.cve(14, win("22631.7000"))
        self.refresh()
        self.assertEqual(self.pc(W11, "26100.1"), "available")
        self.assertEqual(self.pc(W11, "22631.1"), "overdue")

    def test_cannot_tell(self):
        self.three_months()
        self.assertEqual(self.pc(W11, "26100"), "no_build")
        self.assertEqual(self.pc(W11, None), "no_build")
        self.assertEqual(self.pc(W11, "29999.1"), "no_data")
        self.sql("UPDATE threat_intel_sources SET updated_at = now() - interval '8 days'")
        self.assertEqual(self.pc(W11, "26100.7623"), "old_data")
        self.assertEqual(self.pc(W11, "26100.7000"), "overdue", "behind stays behind")

    def test_other_systems_have_no_label(self):
        self.three_months()
        for name, build in (("Ubuntu 24.04 LTS", "6.8.0-31-generic"), ("Microsoft Windows Server 2012 R2 Standard", "9600.22968"), ("Microsoft Windows 7 Professional", "7601.1"), (None, None)):
            self.assertIsNone(self.pc(name, build), name)

    def test_server_and_client_share_a_build_number(self):
        self.cve(30, win("26100.7623"), win("26100.32230", "Windows Server 2025 (Server Core installation)"))
        self.refresh()
        self.assertEqual(self.pc(W11, "26100.7623"), "up_to_date")
        self.assertEqual(self.pc(SRV25, "26100.32230"), "up_to_date")
        self.assertEqual(self.pc(SRV25, "26100.1742", full=True)[:3], ("unknown", "hotpatch", "26100.32230"))

    def test_hotpatch(self):
        self.three_months()
        self.assertEqual(self.pc(ENT, "26100.7171", edition="Enterprise"), "available", "a normal build: no hotpatching")
        self.assertEqual(self.pc(ENT, "26100.7500", edition="Enterprise"), "hotpatch", "may have this month's fixes")
        self.assertEqual(self.pc(W11, "26100.7500"), "available", "Pro has no hotpatching")
        self.assertEqual(self.pc(ENT, "26100.7100", full=True, edition="Enterprise"), ("available", None, "26100.7623", 5, 6, 0))
        self.assertEqual(self.pc(ENT, "26100.6900", full=True, edition="Enterprise")[:1] + self.pc(ENT, "26100.6900", full=True, edition="Enterprise")[4:5], ("overdue", 12))
        # Microsoft sometimes names the hotpatch build in the CVE: the lowest build with the fix counts
        self.cve(1, affected("Microsoft", "Windows 11 Version 24H2", "10.0.26100.7900", "10.0.26100.7850"))
        self.refresh()
        self.assertEqual(self.pc(ENT, "26100.7850"), "up_to_date")

    def test_hotpatch_in_a_month_with_an_out_of_band_update(self):
        """Builds of November and December 2026: normal 10248 and 10251, hotpatch 10185, 10187 and 10191."""
        self.cve(53, win("26100.9999"), count=6)
        self.cve(25, win("26100.10248"), count=6)
        self.cve(23, win("26100.10251"))
        self.refresh()
        for build in ("26100.10185", "26100.10191"):
            self.assertEqual(self.pc(ENT, build, edition="Enterprise"), "hotpatch")
            self.assertEqual(self.pc(W11, build), "overdue", "Pro has no hotpatching")
        self.assertEqual(self.pc(ENT, "26100.9999", edition="Enterprise"), "overdue")
        self.assertEqual(self.pc(ENT, "26100.9900", edition="Enterprise"), "overdue", "missed December whatever it uses")

    def test_mac(self):
        self.cve(60, affected("Apple", "macOS", "15.7.2", "26.1"), affected("Apple", "iOS and iPadOS", "26.9"))
        self.cve(20, affected("Apple", "macOS", "26.2"))
        self.cve(3, affected("Apple", "macOS", "26.3.1 (a)", "26.4"))
        self.refresh()
        mac = lambda v, **k: self.pc("macOS Tahoe", "25A1", v, **k)  # noqa: E731
        self.assertEqual(mac("15.7.2"), "up_to_date", "compared within macOS 15 only")
        self.assertEqual(mac("15.5", full=True), ("overdue", None, "15.7.2", 60, 1, 0))
        self.assertEqual(mac("26.2"), "available")
        self.assertEqual(mac("26.3.1", full=True)[:3], ("available", None, "26.3.1 (a)"))
        self.assertEqual(mac("26.3.1 (a)"), "up_to_date")
        self.assertEqual(mac("26.10"), "up_to_date")
        self.assertEqual(mac(None), "no_build")

    def test_a_typing_error_in_one_cve_is_ignored(self):
        self.three_months()
        self.cve(60, win("26100.99999"))
        self.refresh()
        self.assertEqual(self.pc(W11, "26100.7623"), "up_to_date")

    def test_late_cves_of_an_old_mac_update_do_not_hide_the_latest(self):
        self.cve(40, affected("Apple", "macOS", "15.8.5"))
        self.cve(5, affected("Apple", "macOS", "15.3"), count=6)
        self.refresh()
        self.assertEqual(self.pc("macOS Sequoia", "24D1", "15.3"), "overdue")

    def test_rejected_and_odd_entries(self):
        self.cve(9, win("26100.9000"), status="Rejected")
        self.cve(9, {"vendor": "Microsoft", "product": "Windows 11 Version 24H2"}, affected("Microsoft", "Windows Defender", "10.0.26100.1"), {"vendor": None}, {"versions": "x"})
        self.sql("INSERT INTO nvd_cves (cve_id, published, raw_json) VALUES ('CVE-2026-90000', now(), '{\"cve\": {\"affected\": {}}}'), ('CVE-2026-90001', now(), NULL)")
        self.assertEqual(self.refresh(), 0)

    def test_refresh_reads_changes_only_and_corrects_them(self):
        ids = self.cve(30, win("26100.7000"), count=2)
        self.assertEqual(self.refresh(), 1)
        self.sql("UPDATE nvd_cves SET updated_at = now() - interval '9 days', raw_json = '{}' WHERE cve_id = %s", ids[0])
        self.sql("UPDATE nvd_cves SET raw_json = %s WHERE cve_id = %s", json.dumps({"cve": {"affected": [{"affectedData": [win("26100.7001")]}]}}), ids[1])
        self.refresh()
        self.assertEqual(self.sql("SELECT label, cves FROM os_updates ORDER BY 1"), [("26100.7000", 1), ("26100.7001", 1)])

    def test_missing_cves_and_rights(self):
        self.three_months()
        newest = self.sql("SELECT max(cve_id) FROM nvd_cves")[0][0]
        self.sql("INSERT INTO cve_threat_intel VALUES (%s, true, true)", newest)
        self.assertEqual(self.pc(W11, "26100.7171", full=True)[4:], (6, 1))
        self.sql("INSERT INTO agents (id, os_name, os_build) VALUES ('hidden', %s, '26100.1')", W11)
        self.sql("INSERT INTO agents (id, status, os_name, os_build) VALUES ('old', 'retired', %s, '26100.1')", W11)
        self.sql("SET ROLE authenticated")
        try:
            self.assertEqual(self.sql("SELECT agent_id FROM asset_os_updates()"), [("pc",)])
            rows = self.sql("SELECT cve_id, fixed_in, kev FROM asset_os_missing_cves('pc')")
            self.assertEqual((len(rows), rows[0]), (6, (newest, "26100.7623", True)))
            self.assertEqual(self.sql("SELECT * FROM asset_os_missing_cves('hidden')"), [])
        finally:
            self.sql("RESET ROLE")

    def test_download_refreshes_and_survives_a_failure(self):
        self.cve(3, win("26100.7000"))
        download_status.refresh_os_updates(self.conn, "test")
        self.assertEqual(self.sql("SELECT count(*) FROM os_updates")[0][0], 1)
        self.sql("ALTER FUNCTION refresh_os_updates() RENAME TO gone")
        try:
            download_status.refresh_os_updates(self.conn, "test")
        finally:
            self.sql("ALTER FUNCTION gone() RENAME TO refresh_os_updates")


if __name__ == "__main__":
    unittest.main()
