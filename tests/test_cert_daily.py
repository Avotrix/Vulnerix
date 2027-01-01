"""CERT-In daily job: last year's numbers after New Year, and nothing is missed without a problem being reported."""
import datetime
import sys
import types
import unittest
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
with mock.patch.dict(sys.modules, {"cert_in_db": types.SimpleNamespace(
        get_connection=None, upsert_items=None, get_max_civn_number=None, get_existing_civns=None)}):
    import daily_cert_extract as job


def civns(year, *numbers):
    return {f"CIVN-{year}-{n:04d}" for n in numbers}


class YearsToCheck(unittest.TestCase):
    def test_last_year_is_checked_after_new_year(self):
        self.assertEqual(job.years_to_check(datetime.date(2027, 1, 1)), [2026, 2027])
        self.assertEqual(job.years_to_check(datetime.date(2027, 2, 28)), [2026, 2027])

    def test_only_this_year_from_march(self):
        self.assertEqual(job.years_to_check(datetime.date(2027, 3, 1)), [2027])
        self.assertEqual(job.years_to_check(datetime.date(2026, 12, 31)), [2026])


class Run(unittest.TestCase):
    """main() with a fake CERT-In site."""

    def run_main(self, known, site, day=(2027, 1, 1), listed=None, broken=(), argv=("x",)):
        """known, site: CIVN numbers in the database and on CERT-In. listed: what the list page shows
        (default: the newest 20 of the site; an Exception is raised). broken: pages that fail to load."""
        asked, saved = [], []

        def page(url, params=None):
            if params:
                if isinstance(listed, Exception):
                    raise listed
                shown = site if listed is None else listed
                return " ".join(sorted(c for c in shown if f"-{params['year']}-" in c)[-20:])
            civn = url.split("VLCODE=")[1]
            asked.append(civn)
            if civn in broken:
                raise OSError("connection timed out")
            return civn if civn in site else "no such note"

        class Day(datetime.date):
            @classmethod
            def today(cls):
                return cls(*day)

        def last(conn, year):
            return max((int(c[-4:]) for c in known if f"-{year}-" in c), default=0)

        with mock.patch.object(datetime, "date", Day), mock.patch.object(job, "YEAR", str(day[0])), \
                mock.patch.object(job, "get_connection", return_value=mock.MagicMock()), \
                mock.patch.object(job, "get_max_civn_number", side_effect=last), \
                mock.patch.object(job, "get_existing_civns", return_value=set(known)), \
                mock.patch.object(job, "fetch_page", side_effect=page), \
                mock.patch.object(job, "parse_vulnerability", side_effect=lambda u: {"civn_name": u.split("VLCODE=")[1]}), \
                mock.patch.object(job, "upsert_items", side_effect=lambda c, i: saved.extend(x["civn_name"] for x in i) or len(i)), \
                mock.patch.object(job.time, "sleep"), mock.patch.object(sys, "argv", list(argv)):
            problems = job.main()
        return asked, saved, problems

    def test_finds_late_advisory_and_first_of_the_new_year(self):
        asked, saved, problems = self.run_main(civns(2026, 637, 638), civns(2026, 637, 638, 639) | civns(2027, 1))
        self.assertEqual(saved, ["CIVN-2026-0639", "CIVN-2027-0001"])
        self.assertEqual(asked, ["CIVN-2026-0639", "CIVN-2026-0640", "CIVN-2027-0001", "CIVN-2027-0002"])
        self.assertEqual(problems, [])

    def test_new_year_without_advisories_is_no_problem(self):
        self.assertEqual(self.run_main(civns(2026, 638), civns(2026, 638))[1:], ([], []))

    def test_empty_database_does_not_load_last_year(self):
        asked, _, _ = self.run_main(set(), civns(2026, 639) | civns(2027, 1))
        self.assertEqual(asked, ["CIVN-2027-0001", "CIVN-2027-0002"])

    def test_dry_run_fetches_nothing(self):
        self.assertEqual(self.run_main(civns(2026, 638), civns(2026, 639), argv=("x", "--dry-run")), ([], [], None))

    def test_a_number_that_was_never_published_does_not_stop_the_download(self):
        _, saved, problems = self.run_main(civns(2027, 99, 100), civns(2027, 99, 100, *range(103, 140)), (2027, 5, 1))
        self.assertEqual(saved, sorted(civns(2027, *range(103, 140))), "also the ones before the 20 listed")
        self.assertEqual(problems, [])

    def test_an_older_advisory_missing_from_the_database_is_loaded(self):
        _, saved, problems = self.run_main(civns(2027, 99, 101), civns(2027, 99, 100, 101), (2027, 5, 1))
        self.assertEqual((saved, problems), (["CIVN-2027-0100"], []))

    def test_an_unreadable_advisory_is_reported_and_later_ones_wait_for_it(self):
        site = civns(2027, 100, 101, 102, 103)
        _, saved, problems = self.run_main(civns(2027, 100), site, (2027, 5, 1), broken=civns(2027, 102))
        self.assertEqual(saved, ["CIVN-2027-0101"])
        self.assertEqual(problems, ["CIVN-2027-0102 could not be read from CERT-In (connection timed out)."])

    def test_cert_in_down_is_reported_after_one_page(self):
        asked, saved, problems = self.run_main(civns(2027, 100), set(), (2027, 5, 1), broken=civns(2027, 101))
        self.assertEqual((asked, saved, len(problems)), (["CIVN-2027-0101"], [], 1))

    def test_list_page_that_fails_or_changed_is_reported(self):
        for listed in (set(), OSError("HTTP 500")):
            _, _, problems = self.run_main(civns(2027, 100), civns(2027, 100), (2027, 5, 1), listed=listed)
            self.assertEqual(len(problems), 1, listed)

    def test_listed_advisory_without_a_page_is_reported(self):
        site = civns(2027, 100)
        _, _, problems = self.run_main(site, site, (2027, 5, 1), listed=site | civns(2027, 101))
        self.assertIn("CIVN-2027-0101", problems[0])


if __name__ == "__main__":
    unittest.main()
