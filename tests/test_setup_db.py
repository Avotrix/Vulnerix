"""Unit tests for upgrading a database that has no record of applied migrations (no database needed)."""
import os
import sys
import unittest
from unittest import mock

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ROOT)
import setup_db  # noqa: E402

ALL = sorted(p.name for p in setup_db.MIGRATIONS_DIR.glob("*.sql"))
WIPES_RESULTS = "20260520000000_tech_stack_results_nvd.sql"


class UpgradeWithoutRecord(unittest.TestCase):
    def run_main(self, present, done=(), fixes=()):
        ran, recorded = [], []
        with mock.patch.object(sys, "argv", ["setup_db.py"]), \
             mock.patch.object(setup_db, "connect"), mock.patch.object(setup_db, "admin_step"), \
             mock.patch.object(setup_db, "applied_set", return_value=set(done)), \
             mock.patch.object(setup_db, "already_in_database", side_effect=lambda c, names: set(present) & set(names)), \
             mock.patch.object(setup_db, "ownership_fixes", return_value=list(fixes)), \
             mock.patch.object(setup_db, "run_file", side_effect=lambda c, p: (ran.append(p.name) or (True, None))), \
             mock.patch.object(setup_db, "run_sql", return_value=(True, None)), \
             mock.patch.object(setup_db, "record", side_effect=lambda c, name, note=None: recorded.append(name)), \
             mock.patch("builtins.print"):
            if fixes:
                with self.assertRaises(SystemExit):
                    setup_db.main()
            else:
                setup_db.main()
        return ran, recorded

    def test_objects_of_another_owner_stop_the_run_before_any_change(self):
        ran, recorded = self.run_main(setup_db.APPLIED_CHECKS, fixes=["ALTER TABLE public.x OWNER TO postgres;"])
        self.assertEqual((ran, recorded), ([], []))

    def test_only_objects_that_the_update_touches_are_reported(self):
        conn = mock.MagicMock()
        conn.cursor.return_value.__enter__.return_value.fetchall.return_value = [("mine", "A"), ("other_app", "B")]
        self.assertEqual(setup_db.ownership_fixes(conn, ["CREATE OR REPLACE FUNCTION public.mine() ..."]), ["A"])

    def test_changes_already_in_the_database_are_recorded_and_not_run(self):
        ran, recorded = self.run_main(setup_db.APPLIED_CHECKS)
        self.assertNotIn(WIPES_RESULTS, ran)
        self.assertEqual(set(ran), set(ALL) - set(setup_db.APPLIED_CHECKS))
        self.assertEqual(recorded, ALL)

    def test_new_database_runs_every_file(self):
        ran, _ = self.run_main(())
        self.assertEqual(ran, ALL)

    def test_recorded_files_are_left_alone(self):
        ran, recorded = self.run_main((), done=ALL)
        self.assertEqual((ran, recorded), ([], []))

    def test_checks_name_real_files(self):
        self.assertEqual(set(setup_db.APPLIED_CHECKS) - set(ALL), set())

    def test_every_old_file_that_can_lose_data_has_a_check(self):
        for name in ALL:
            sql = (setup_db.MIGRATIONS_DIR / name).read_text(encoding="utf-8-sig")
            if name[:8] <= setup_db.LEGACY_LAST and "TRUNCATE TABLE" in sql:
                self.assertIn(name, setup_db.APPLIED_CHECKS)


if __name__ == "__main__":
    unittest.main()
