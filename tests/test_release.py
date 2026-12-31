"""Unit tests for the release script (.github/scripts/release.py)."""
import importlib.util
import os
import shutil
import tempfile
import unittest
import zipfile
from datetime import date

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
spec = importlib.util.spec_from_file_location("release", os.path.join(ROOT, ".github", "scripts", "release.py"))
release = importlib.util.module_from_spec(spec)
spec.loader.exec_module(release)


class ReleaseTest(unittest.TestCase):
    def setUp(self):
        self.addCleanup(os.chdir, os.getcwd())
        self.dir = tempfile.mkdtemp()
        self.addCleanup(shutil.rmtree, self.dir)

    def test_repository_is_consistent(self):
        os.chdir(ROOT)
        self.assertEqual(release.problems(release.current_version()), [])

    def test_prepare_changes_every_place(self):
        for path in {p for p, _ in release.PLACES}:
            target = os.path.join(self.dir, path)
            os.makedirs(os.path.dirname(target), exist_ok=True)
            shutil.copy(os.path.join(ROOT, path), target)
        os.chdir(self.dir)
        old = release.current_version()
        release.write("CHANGELOG.md", f"# Changelog\n\n## Unreleased\n\n- New thing.\n\n## v{old} (May 2026)\n\n- Old.\n")
        release.prepare("99.0.0", "Summary.", date(2027, 1, 5))
        self.assertEqual(release.check(), "99.0.0")
        notes = release.read("RELEASE_NOTES_v99.0.0.md")
        self.assertEqual(notes, "## v99.0.0 (January 2027)\n\nSummary.\n\n- New thing.\n")
        self.assertIn(f"## v{old} (May 2026)\n\n- Old.", release.read("CHANGELOG.md"))
        self.assertNotIn("Unreleased", release.read("CHANGELOG.md"))
        with self.assertRaises(SystemExit):
            release.prepare("98.0.0", "Older version.")

    def test_secrets_are_found(self):
        path = os.path.join(self.dir, "a.zip")
        fine = ["Vulnerix/.env.example", "Vulnerix/supabase/migrations/1.sql", "Vulnerix/install.py"]
        bad = ["Vulnerix/.env", "Vulnerix/.env.local", "Vulnerix/backup.sql", "Vulnerix/data/live.dump", "Vulnerix/tls.key"]
        with zipfile.ZipFile(path, "w") as z:
            for name in fine + bad:
                z.writestr(name, "x")
            z.writestr("Vulnerix/notes.txt", "token ghp_" + "a" * 36)
        self.assertEqual(release.forbidden_files(path), bad + ["Vulnerix/notes.txt"])

    def test_links_work_on_the_release_page(self):
        text = "[a](docs/upgrade.md) [b](https://example.com) [c](#top)"
        self.assertEqual(release.absolute_links(text, "1.2.3"),
                         f"[a]({release.REPO_URL}/blob/v1.2.3/docs/upgrade.md) [b](https://example.com) [c](#top)")


if __name__ == "__main__":
    unittest.main()
