"""Prepare, check and package a Vulnerix release. Used by .github/workflows/ci.yml, see CONTRIBUTING.md.

  python .github/scripts/release.py prepare 3.3.0 "Vulnerix v3.3.0 adds ..."   start a version (edits files)
  python .github/scripts/release.py check                                      version, notes and changelog agree
  python .github/scripts/release.py package OUT_DIR                            check, then build zip and notes
"""
import os
import re
import subprocess
import sys
import zipfile
from datetime import date

REPO_URL = "https://github.com/Avotrix/Vulnerix"
VERSION_FILE = "src/lib/version.ts"
SEMVER = r"\d+\.\d+\.\d+"

# Every place that names the current version. (file, text around it); {v} is the version.
PLACES = [
    (VERSION_FILE, 'APP_VERSION = "{v}"'),
    ("install.py", '"VULNERIX_VERSION": "{v}"'),
    ("install.py", "Vulnerix v{v} installer"),
    ("install.py", "Install Vulnerix v{v}"),
    ("install.sh", "Vulnerix v{v} installer"),
    ("install.ps1", "Vulnerix v{v} installer"),
    (".env.example", 'VULNERIX_VERSION="{v}"'),
    ("README.md", "Vulnerix-v{v}.zip"),
    ("README.md", "RELEASE_NOTES_v{v}.md"),
    ("docs/install.md", "Vulnerix-v{v}.zip"),
    ("docs/upgrade.md", "Vulnerix-v{v}.zip"),
]

# Development files that are not part of the download.
EXCLUDE = [".github", "tests", "deploy/dev", "docs/dev-deploy.md"]

FORBIDDEN_NAME = re.compile(
    r"(^|/)(\.env(?!\.example$)[^/]*|id_(rsa|ed25519)[^/]*|[^/]+\.(pem|key|p12|pfx|dump|bak|sqlite3?|db|sql\.gz))$", re.I)
SECRET = re.compile(
    rb"-----BEGIN [A-Z ]*PRIVATE KEY-----\s+[A-Za-z0-9+/=]{20}|\bgh[pousr]_[A-Za-z0-9]{36}|\bAKIA[0-9A-Z]{16}\b"
    rb"|\beyJ[\w-]{15,}\.eyJ[\w-]{15,}\.[\w-]{20,}")


def read(path):
    with open(path, encoding="utf-8", newline="") as f:
        return f.read()


def write(path, text):
    with open(path, "w", encoding="utf-8", newline="") as f:
        f.write(text)


def place_pattern(template):
    before, after = template.split("{v}")
    return re.compile(f"({re.escape(before)})({SEMVER})({re.escape(after)})")


def current_version():
    m = place_pattern('APP_VERSION = "{v}"').search(read(VERSION_FILE))
    if not m:
        raise SystemExit(f"No version found in {VERSION_FILE}")
    return m.group(2)


def problems(version):
    out = []
    for path, template in PLACES:
        found = {m.group(2) for m in place_pattern(template).finditer(read(path))}
        if found != {version}:
            out.append(f"{path}: expected \"{template.format(v=version)}\", found {', '.join(sorted(found)) or 'nothing'}")
    notes = f"RELEASE_NOTES_v{version}.md"
    if not os.path.exists(notes) or not read(notes).strip():
        out.append(f"{notes} is missing or empty")
    if not re.search(rf"^## v{re.escape(version)}\b", read("CHANGELOG.md"), re.M):
        out.append(f"CHANGELOG.md has no \"## v{version}\" section")
    return out


def check():
    version = current_version()
    found = problems(version)
    if found:
        raise SystemExit(f"Version {version} is not ready for a release:\n- " + "\n- ".join(found))
    return version


def forbidden_files(zip_path):
    """Names in the zip that look like secrets, database copies or loose SQL dumps."""
    bad = []
    with zipfile.ZipFile(zip_path) as z:
        for info in z.infolist():
            name = info.filename
            if name.endswith("/"):
                continue
            loose_sql = name.lower().endswith(".sql") and "/supabase/" not in name
            if FORBIDDEN_NAME.search(name) or loose_sql or SECRET.search(z.read(info)):
                bad.append(name)
    return bad


def absolute_links(notes, version):
    """Relative links work in the repository but not on the release page."""
    return re.sub(r"\]\((?!https?:|#|mailto:)(?:\./)?([^)\s]+)\)", rf"]({REPO_URL}/blob/v{version}/\1)", notes)


def package(out_dir):
    version = check()
    os.makedirs(out_dir, exist_ok=True)
    zip_path = os.path.join(out_dir, f"Vulnerix-v{version}.zip")
    subprocess.run(["git", "archive", "--format=zip", "--prefix=Vulnerix/", "-o", zip_path, "HEAD", "--", "."]
                   + [f":(exclude){p}" for p in EXCLUDE], check=True)
    bad = forbidden_files(zip_path)
    if bad:
        os.remove(zip_path)
        raise SystemExit("These files may hold secrets or data and must not be published:\n- " + "\n- ".join(bad))
    write(os.path.join(out_dir, "notes.md"), absolute_links(read(f"RELEASE_NOTES_v{version}.md"), version))
    print(f"Built {zip_path}")
    if os.environ.get("GITHUB_OUTPUT"):
        with open(os.environ["GITHUB_OUTPUT"], "a", encoding="utf-8") as f:
            f.write(f"version={version}\n")


def prepare(version, summary, today=None):
    if not re.fullmatch(SEMVER, version):
        raise SystemExit("The version must look like 3.3.0")
    old = current_version()
    if [int(x) for x in version.split(".")] <= [int(x) for x in old.split(".")]:
        raise SystemExit(f"{version} is not newer than {old}")
    changelog = read("CHANGELOG.md")
    m = re.search(r"^## Unreleased[ \t]*\r?\n(.*?)(?=^## |\Z)", changelog, re.M | re.S)
    if not m or not m.group(1).strip():
        raise SystemExit("CHANGELOG.md has nothing under \"## Unreleased\"")
    section = f"## v{version} ({(today or date.today()):%B %Y})\n\n{summary.strip()}\n\n{m.group(1).strip()}\n"
    write("CHANGELOG.md", changelog[:m.start()] + section + "\n" + changelog[m.end():])
    write(f"RELEASE_NOTES_v{version}.md", section)
    for path, template in PLACES:
        write(path, place_pattern(template).sub(rf"\g<1>{version}\g<3>", read(path)))
    check()
    print(f"Prepared v{version}. Review the changes, then open a pull request.")


if __name__ == "__main__":
    args = sys.argv[1:]
    if args == ["check"]:
        print(f"v{check()} is consistent")
    elif len(args) == 2 and args[0] == "package":
        package(args[1])
    elif len(args) == 3 and args[0] == "prepare":
        prepare(args[1], args[2])
    else:
        raise SystemExit(__doc__)
