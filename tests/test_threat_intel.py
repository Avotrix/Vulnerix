"""Unit tests for threat_intel feed parsing and scheduling (no network or database)."""
import gzip
import json
import os
import sys
import unittest
from datetime import date, datetime, timedelta, timezone

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
import threat_intel as ti  # noqa: E402

NOW = datetime(2026, 12, 28, 12, 0, tzinfo=timezone.utc)


def kev_feed(n=ti.KEV_MIN_ROWS, **first):
    rows = [{"cveID": f"CVE-2024-{10000 + i}", "dateAdded": "2024-05-01", "dueDate": "2024-05-22",
             "knownRansomwareCampaignUse": "Unknown"} for i in range(n)]
    rows[0].update(first)
    return json.dumps({"dateReleased": "2026-12-23T17:48:01.4745Z", "vulnerabilities": rows}).encode()


def epss_feed(n=ti.EPSS_MIN_ROWS, first="CVE-2021-44228,0.97565,0.99999", header="cve,epss,percentile"):
    lines = ["#model_version:v2026.06.15,score_date:2026-12-28T12:00:19Z", header, first]
    lines += [f"CVE-2020-{100000 + i},0.00042,0.05" for i in range(n - 1)]
    return gzip.compress("\n".join(lines).encode())


class ParseKev(unittest.TestCase):
    def test_reads_dates_and_ransomware_use(self):
        released, rows = ti.parse_kev(kev_feed(cveID="cve-2021-44228", knownRansomwareCampaignUse="Known"))
        self.assertEqual(released, date(2026, 12, 23))
        self.assertEqual(rows[0], ("CVE-2021-44228", date(2024, 5, 1), date(2024, 5, 22), True))
        self.assertFalse(rows[1][3])

    def test_a_truncated_catalog_is_refused(self):
        # A short file would clear the "known exploited" flag from every CVE it leaves out.
        with self.assertRaises(ti.FeedError):
            ti.parse_kev(kev_feed(n=ti.KEV_MIN_ROWS - 1))

    def test_an_error_page_is_refused(self):
        with self.assertRaises(ti.FeedError):
            ti.parse_kev(b"<html>Access denied</html>")

    def test_rows_without_a_valid_cve_id_are_skipped(self):
        _, rows = ti.parse_kev(kev_feed(n=ti.KEV_MIN_ROWS + 1, cveID="not-a-cve"))
        self.assertEqual(len(rows), ti.KEV_MIN_ROWS)


class ParseEpss(unittest.TestCase):
    def test_reads_score_date_and_scores(self):
        day, rows = ti.parse_epss(epss_feed())
        self.assertEqual(day, date(2026, 12, 28))
        self.assertEqual(rows[0], ("CVE-2021-44228", 0.97565, 0.99999))

    def test_scores_outside_0_to_1_are_skipped(self):
        _, rows = ti.parse_epss(epss_feed(n=ti.EPSS_MIN_ROWS + 1, first="CVE-2021-44228,97.5,0.9"))
        self.assertEqual(len(rows), ti.EPSS_MIN_ROWS)

    def test_a_truncated_or_changed_file_is_refused(self):
        for body in (epss_feed(n=ti.EPSS_MIN_ROWS - 1), epss_feed(header="cve,score"), b"not gzip", epss_feed()[:-50]):
            with self.assertRaises(ti.FeedError):
                ti.parse_epss(body)


class IsDue(unittest.TestCase):
    def test_first_run_is_due(self):
        self.assertTrue(ti.is_due(None, None, NOW))

    def test_waits_until_the_data_is_most_of_a_day_old(self):
        self.assertFalse(ti.is_due(NOW - timedelta(hours=5), NOW - timedelta(hours=5), NOW))
        self.assertTrue(ti.is_due(NOW - timedelta(hours=21), NOW - timedelta(hours=21), NOW))

    def test_a_failed_download_is_retried_hourly_not_every_5_minutes(self):
        self.assertFalse(ti.is_due(None, NOW - timedelta(minutes=5), NOW))
        self.assertTrue(ti.is_due(None, NOW - timedelta(minutes=61), NOW))


class Download(unittest.TestCase):
    def test_falls_back_to_the_next_address_when_the_first_fails(self):
        def get(url):
            if url == "a":
                raise OSError("blocked")
            return b"body-" + url.encode()
        self.assertEqual(ti.first_good(["a", "b"], bytes.decode, get), "body-b")

    def test_falls_back_when_the_first_address_returns_a_bad_file(self):
        def parse(body):
            if body == b"a":
                raise ti.FeedError("bad file")
            return body
        self.assertEqual(ti.first_good(["a", "b"], parse, str.encode), b"b")

    def test_reports_every_failure_when_nothing_works(self):
        def get(url):
            raise OSError(f"{url} down")
        with self.assertRaisesRegex(ti.FeedError, "a down.*b down"):
            ti.first_good(["a", "b"], bytes, get)


if __name__ == "__main__":
    unittest.main()
