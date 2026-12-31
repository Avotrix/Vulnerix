"""Unit tests for publishing the bundled agents at install time (no Docker, network or database)."""
import os
import subprocess
import sys
import unittest
from unittest import mock

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ROOT)
import install  # noqa: E402

vx = install.vx
LINUX_V = install.BUNDLED_AGENTS["linux"]["version"]
SIGNED = install.read_signatures(install.Path(ROOT, "download", "SIGNATURES"))


class PublishAgent(unittest.TestCase):
    def publish(self, existing="0", upload=(200, ""), platform="linux"):
        with mock.patch.object(vx, "psql", return_value=existing) as psql, \
             mock.patch.object(vx, "storage_upload", return_value=upload) as up, \
             mock.patch.object(vx, "wait_healthy"), mock.patch.object(vx, "ok"), \
             mock.patch.object(vx, "info"), mock.patch.object(vx, "warn") as warn:
            install.publish_agent(platform)
        return psql, up, warn

    def test_uploads_script_and_both_cpu_types_then_adds_rows(self):
        psql, up, warn = self.publish()
        self.assertEqual(sorted(c.args[1] for c in up.call_args_list),
                         [f"releases/linux/{LINUX_V}/{n}" for n in ("VulnerixAgent-amd64", "VulnerixAgent-arm64", "install-linux.sh")])
        sql = psql.call_args_list[-1].args[0]
        self.assertIn("agent_releases", sql)
        self.assertIn("'arm64'", sql)
        for name in ("VulnerixAgent-amd64", "VulnerixAgent-arm64"):
            self.assertIn(SIGNED[f"linux/{name}"], sql)
        warn.assert_not_called()

    def test_every_bundled_binary_has_a_signature(self):
        for a in install.BUNDLED_AGENTS.values():
            for name in a["binaries"].values():
                self.assertRegex(SIGNED.get(f"{a['folder']}/{name}", ""), r"^[A-Za-z0-9+/]{100,}=*$")

    def test_release_already_on_the_server_is_not_touched(self):
        psql, up, _ = self.publish(existing="1\n")
        up.assert_not_called()
        self.assertEqual(psql.call_count, 1)

    def test_failed_upload_warns_and_adds_no_rows(self):
        psql, _, warn = self.publish(upload=(500, "down"))
        self.assertEqual(psql.call_count, 1)
        warn.assert_called_once()

    def test_mac_agent_has_one_binary_and_its_scripts(self):
        psql, up, warn = self.publish(platform="macos")
        self.assertEqual(sorted(c.args[1].split("/")[-1] for c in up.call_args_list),
                         ["README.txt", "VulnerixAgent", "install.sh", "jamf-install.sh", "uninstall.sh"])
        self.assertNotIn("agent_release_files", psql.call_args_list[-1].args[0])
        self.assertIn(SIGNED["mac/VulnerixAgent"], psql.call_args_list[-1].args[0])
        warn.assert_not_called()

    def publish_msi(self, existing):
        with mock.patch.object(vx, "psql", return_value=existing), mock.patch.object(vx, "wait_healthy"), \
             mock.patch.object(vx, "storage_upload", return_value=(200, "")) as up, \
             mock.patch.object(vx, "ok"), mock.patch.object(vx, "info"), mock.patch.object(vx, "warn") as warn:
            install.publish_windows_msi()
        warn.assert_not_called()
        return up

    def test_windows_msi_is_uploaded_once_and_never_replaced(self):
        self.assertEqual(self.publish_msi("0").call_args.args[1], "VulnerixAgent.msi")
        self.publish_msi("1").assert_not_called()

    def test_version_matches_the_bundled_agent(self):
        for a in install.BUNDLED_AGENTS.values():
            for name in a["binaries"].values():
                with open(os.path.join(ROOT, "download", a["folder"], name), "rb") as f:
                    self.assertIn(b"\0" + a["version"].encode() + b"\0", f.read())


@unittest.skipUnless(sys.platform.startswith("linux"), "bash script")
class InstallerCheck(unittest.TestCase):
    """verify_agent from install-linux.sh: checksum always, signature when the server has one."""

    def verify(self, sha, signature, path=None, version="1.0.0"):
        script_path = os.path.join(ROOT, "download", "linux", "install-linux.sh")
        path = path or script_path
        with open(script_path, encoding="utf-8") as f:
            text = f.read()
        func = text[text.index("verify_agent() {"):text.index("\nsay \"Vulnerix Agent for Linux")]
        script = 'TMPD=$(mktemp -d); say() { echo "$*"; }\n' + func + f'\nverify_agent "{path}" {version} "{sha}" "{signature}"; rc=$?; rm -rf "$TMPD"; exit $rc'
        return subprocess.run(["bash", "-c", script], capture_output=True, text=True)

    def test_checksum_and_signature_rules(self):
        path = os.path.join(ROOT, "download", "linux", "install-linux.sh")
        good = subprocess.run(["sha256sum", path], capture_output=True, text=True).stdout.split()[0]
        self.assertEqual(self.verify(good, "").returncode, 0)
        self.assertNotEqual(self.verify("0" * 64, "").returncode, 0)
        self.assertNotEqual(self.verify(good, "aW52YWxpZA==").returncode, 0)

    def test_bundled_signature_is_accepted(self):
        for arch in ("amd64", "arm64"):
            path = os.path.join(ROOT, "download", "linux", f"VulnerixAgent-{arch}")
            sha = subprocess.run(["sha256sum", path], capture_output=True, text=True).stdout.split()[0]
            self.assertEqual(self.verify(sha, SIGNED[f"linux/VulnerixAgent-{arch}"], path, LINUX_V).returncode, 0)


if __name__ == "__main__":
    unittest.main()
