"""CERT-In daily job: last year's advisory numbers are still checked after New Year."""
import datetime
import sys
import types
import unittest
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
with mock.patch.dict(sys.modules, {"cert_in_db": types.SimpleNamespace(
        get_connection=None, upsert_items=None, get_max_civn_number=None)}):
    import daily_cert_extract as job


class YearsToCheck(unittest.TestCase):
    def test_last_year_is_checked_after_new_year(self):
        self.assertEqual(job.years_to_check(datetime.date(2027, 1, 1)), [2026, 2027])
        self.assertEqual(job.years_to_check(datetime.date(2027, 2, 28)), [2026, 2027])

    def test_only_this_year_from_march(self):
        self.assertEqual(job.years_to_check(datetime.date(2027, 3, 1)), [2027])
        self.assertEqual(job.years_to_check(datetime.date(2026, 12, 31)), [2026])


class RunInJanuary(unittest.TestCase):
    """main() on 1 January with a fake CERT-In site: 2026 ends at 0639, 2027 starts with 0001."""

    def run_main(self, known, argv=("x",)):
        site = {"CIVN-2026-0639", "CIVN-2027-0001"}
        asked, saved = [], []

        def page(url):
            asked.append(url.split("VLCODE=")[1])
            return asked[-1] if asked[-1] in site else "no such note"

        class Day(datetime.date):
            @classmethod
            def today(cls):
                return cls(2027, 1, 1)

        with mock.patch.object(datetime, "date", Day), mock.patch.object(job, "YEAR", "2027"), \
                mock.patch.object(job, "get_connection", return_value=mock.MagicMock()), \
                mock.patch.object(job, "get_max_civn_number", side_effect=lambda c, y: known.get(y, 0)), \
                mock.patch.object(job, "fetch_page", side_effect=page), \
                mock.patch.object(job, "parse_vulnerability", side_effect=lambda u: u.split("VLCODE=")[1]), \
                mock.patch.object(job, "upsert_items", side_effect=lambda c, i: saved.extend(i) or len(i)), \
                mock.patch.object(job.time, "sleep"), mock.patch.object(sys, "argv", list(argv)):
            job.main()
        return asked, saved

    def test_finds_late_advisory_and_first_of_the_new_year(self):
        asked, saved = self.run_main({"2026": 638})
        self.assertEqual(saved, ["CIVN-2026-0639", "CIVN-2027-0001"])
        self.assertEqual(asked, ["CIVN-2026-0639", "CIVN-2026-0640", "CIVN-2027-0001", "CIVN-2027-0002"])

    def test_empty_database_does_not_load_last_year(self):
        asked, _ = self.run_main({})
        self.assertEqual(asked, ["CIVN-2027-0001", "CIVN-2027-0002"])

    def test_dry_run_fetches_nothing(self):
        self.assertEqual(self.run_main({"2026": 638}, ("x", "--dry-run")), ([], []))


if __name__ == "__main__":
    unittest.main()
