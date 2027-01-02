#!/usr/bin/env python3
"""Vulnerix v3.5.0 installer (Linux and Windows).

  Linux:   sudo bash install.sh          (or: sudo python3 install.py)
  Windows: .\\install.ps1                 (PowerShell, or: python install.py)

What it does, in order (stops with a clear message on any real error;
re-running is safe and skips what is already done):
   1. checks Docker, Docker Compose, Git and Python
   2. asks the questions (ports, web address, admin account, NVD API key, mail, Supabase Studio)
   3. downloads Supabase self-hosted (pinned tag) next to this folder
   4. creates Supabase secrets (never the public demo keys)
   5. starts Supabase and waits until it is healthy
   6. writes Vulnerix .env and installs the Python packages (.venv)
   7. creates the database tables (setup_db.py) and the admin account
   8. deploys the edge functions and publishes the agents on this server
   9. builds and starts the web app
  10. schedules the jobs (cron on Linux, Task Scheduler on Windows)
  11. mail (only if you chose to set it up now)
  12. starts the first CVE download in the background and runs check_install.py
"""
import argparse
import hashlib
import re
import datetime
import os
import shutil
import subprocess
import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent / "tools"))
import vxlib as vx  # noqa: E402

TOTAL = 12
DEFAULT_NVD_IST = "20:30"
DEFAULT_CERT_IST = "19:30"
# Files and edge functions of earlier packages that this release no longer ships (removed on upgrade).
OBSOLETE_APP_PATHS = ["src/hooks/useSplunkData.ts", "supabase/functions/splunk-advisories"]
OBSOLETE_FUNCTIONS = ["splunk-advisories"]


def check_prereqs():
    vx.step(1, TOTAL, "Checking prerequisites and older installs")
    if sys.version_info < (3, 10):
        vx.fail(f"Python 3.10 or newer is required (this is Python {sys.version.split()[0]}).",
                "Linux: Ubuntu 22.04+ and Debian 12+ include it. Windows: install the latest Python from "
                "https://www.python.org/downloads/ and tick 'Add python.exe to PATH'.")
    vx.ok(f"Python {sys.version.split()[0]}")
    for tool, hint in (("docker", "Install Docker Engine (Linux) or Docker Desktop (Windows)."),
                       ("git", "Install Git: Linux 'apt install git', Windows https://git-scm.com/download/win")):
        if not vx.have(tool):
            vx.fail(f"'{tool}' not found.", hint)
    r = vx.run(["docker", "info", "--format", "{{.ServerVersion}}"], check=False, capture=True)
    if r.returncode != 0:
        hint = "Start Docker Desktop and wait until it says 'Engine running'." if vx.IS_WINDOWS else \
               "Start Docker (systemctl start docker) and run the installer with sudo."
        vx.fail("Docker is not running or this user cannot use it.", hint)
    vx.ok(f"Docker {r.stdout.strip()}")
    r = vx.run(["docker", "compose", "version", "--short"], check=False, capture=True)
    if r.returncode != 0:
        vx.fail("Docker Compose v2 not found.", "Linux: apt install docker-compose-plugin")
    vx.ok(f"Docker Compose {r.stdout.strip()}")
    vx.ok("Git found")
    handle_older_installs()
    remove_obsolete_files()


def remove_obsolete_files():
    """An upgrade is unzipped over the old folder; drop files that this release no longer ships."""
    for rel in OBSOLETE_APP_PATHS:
        p = vx.APP_DIR / rel
        if p.is_dir():
            shutil.rmtree(p, ignore_errors=True)
        elif p.exists():
            p.unlink()
        else:
            continue
        vx.ok(f"removed file of an earlier version: {rel}")


def move_aside(folder, why):
    """Never delete an older install (it holds its database): stop it and rename the folder."""
    stamp = datetime.datetime.now().strftime("%Y%m%d-%H%M%S")
    target = folder.parent / f"{folder.name}.old-{stamp}"
    compose_dir = folder / "docker" if (folder / "docker" / "docker-compose.yml").exists() else folder
    if (compose_dir / "docker-compose.yml").exists():
        vx.run(["docker", "compose", "down", "--remove-orphans"], cwd=compose_dir, check=False, capture=True)
    try:
        folder.rename(target)
    except OSError as e:
        vx.fail(f"Could not move the older folder {folder} aside ({e}).",
                "Close any program or terminal that uses files in it (Explorer, editors), then run the installer again.")
    vx.ok(f"older Supabase folder moved aside ({why}): {target}")
    vx.info("Its old database is kept inside that folder. Delete it yourself when you no longer need it.")


def handle_older_installs():
    """1) an incomplete or different-version Supabase folder at our location -> stopped and moved aside, a fresh
          copy is downloaded; if that folder holds a database you choose: keep it (upgrade) or move it aside;
       2) supabase-* containers from ANOTHER folder (their names clash) -> removed after you agree (their data stays)."""
    repo = vx.SUPABASE_DIR.parent
    default_location = not os.environ.get("SUPABASE_DOCKER_DIR")
    if default_location and repo.exists() and any(repo.iterdir()):
        compose_file = vx.SUPABASE_DIR / "docker-compose.yml"
        tag = ""
        if compose_file.exists() and (repo / ".git").exists():
            r = vx.run(["git", "-c", "safe.directory=*", "-C", str(repo), "describe", "--tags", "--exact-match"],
                       check=False, capture=True)
            tag = r.stdout.strip() if r.returncode == 0 else ""
        if not compose_file.exists():
            move_aside(repo, "incomplete download")
        elif tag and tag != vx.SUPABASE_TAG:
            data = vx.SUPABASE_DIR / "volumes" / "db" / "data"
            has_data = data.is_dir() and any(data.iterdir())
            if not has_data:
                move_aside(repo, f"version {tag}, need {vx.SUPABASE_TAG}")
            else:
                print(f"\n  The Supabase folder {repo} is version {tag} (this release uses {vx.SUPABASE_TAG}) and holds a database.")
                print("    Enter / K = keep it and upgrade Vulnerix on it (your data stays in use)")
                print("    F         = move it aside to supabase.old-<date> and start fresh (empty database)")
                while True:
                    v = vx.ask("Keep or fresh", "K").strip().lower()
                    if v in ("k", "keep"):
                        vx.ok(f"keeping the existing Supabase ({tag})")
                        break
                    if v in ("f", "fresh"):
                        move_aside(repo, f"version {tag}, fresh install chosen")
                        break
                    vx.warn("type K or F, or just press Enter")
        elif not tag:
            # Version not readable (no git data): keep it, never risk moving a working install's database.
            vx.warn(f"could not read the Supabase version in {repo}; keeping it as it is")
    others = vx.foreign_supabase_containers()
    if others:
        print("\n  Supabase containers from another folder are on this machine (same names as this install):")
        for name, wd in others:
            print(f"    {name:<34} {wd}")
        print("  They must be removed. Their database files stay in that folder; nothing is deleted from disk.")
        if not vx.yes("Remove these containers now?", True):
            vx.fail("Older Supabase containers are still there.", "Remove them (docker rm -f <name>) or stop that install, then run again.")
        for name, _ in others:
            vx.run(["docker", "rm", "-f", name], check=False, capture=True)
        vx.ok(f"removed {len(others)} older container(s)")


EMAIL_RE = re.compile(r"^[^\s@,;<>]+@[^\s@,;<>]+\.[A-Za-z]{2,}$")
URL_RE = re.compile(r"^https?://[A-Za-z0-9.\-]+(:\d{1,5})?(/[^\s]*)?$")
# Rough CVEs per publish year (2026 measured on a real install; older years from NVD totals).
NVD_PER_YEAR = {2019: 18000, 2020: 19000, 2021: 21000, 2022: 26000, 2023: 30000, 2024: 40000, 2025: 48000}
KB_PER_CVE = 4.2          # measured: 134,908 CVEs = 556 MB
CVES_PER_MIN = 10000      # measured: 101,058 CVEs in about 10 minutes


def nvd_estimate(start, end):
    n = sum(NVD_PER_YEAR.get(y, 100000) for y in range(start, end + 1))
    mb = n * KB_PER_CVE / 1024
    mins = max(5, round(n / CVES_PER_MIN))
    size = f"{mb / 1024:.1f} GB" if mb >= 1000 else f"{int(mb)} MB"
    return n, size, mins


def ask_port(label, preferred, fixed, avoid=()):
    """Ask for a port. Enter = the suggested port: the preferred one if free (or already ours),
    else the next free one. A port used by another program is refused and the next free one suggested."""
    suggested = vx.next_free_port(preferred, avoid)
    if not suggested:
        vx.fail(f"No free port found for the {label} near {preferred}.")
    if suggested != str(preferred) and not fixed:
        vx.info(f"port {preferred} is used by another program on this machine; suggesting {suggested}")
    while True:
        v = fixed or vx.ask(f"{label} port (press Enter for {suggested})", suggested)
        if not v.isdigit() or not 1 <= int(v) <= 65535:
            if fixed:
                vx.fail(f"{label} port '{v}' is not a number between 1 and 65535.")
            vx.warn("enter a number between 1 and 65535, or just press Enter")
            continue
        if v in avoid:
            if fixed:
                vx.fail(f"Port {v} is already chosen for another part of Vulnerix.")
            vx.warn(f"port {v} is already chosen for another part of Vulnerix - choose another one")
            continue
        if vx.port_usable(v):
            return v
        if fixed:
            vx.fail(f"Port {v} is already used by another program.", "Free it, or choose another port.")
        alt = vx.next_free_port(int(v) + 1, avoid)
        vx.warn(f"port {v} is already used by another program (or reserved by Windows). Free one: {alt}")
        suggested = alt


def auto_port(name, preferred, avoid):
    """Ports the user is not asked about: keep the preferred / saved one if usable, else take the next free one."""
    p = vx.next_free_port(preferred, avoid)
    if not p:
        vx.fail(f"No free port found for {name} near {preferred}.")
    if p != str(preferred):
        vx.info(f"{name}: port {preferred} is used by another program, using {p}")
    return p


def questions(args):
    vx.step(2, TOTAL, "Settings (all questions now; the rest runs on its own)")
    old = vx.read_env(vx.APP_ENV)
    sb = vx.read_env(vx.SB_ENV)
    ip = vx.guess_host_ip()
    this_year = datetime.date.today().year
    print("  Press Enter to accept the value shown in [brackets].\n")
    s = {}
    # 1-2. ports
    s["web_port"] = ask_port("Web app", "8080", args.web_port)
    s["api_port"] = ask_port("API", sb.get("KONG_HTTP_PORT", "8000"), args.api_port, avoid={s["web_port"]})
    # Not asked: API HTTPS port and the local database port. Kept if free, else the next free port is used.
    used = {s["web_port"], s["api_port"]}
    s["api_https_port"] = auto_port("API HTTPS", sb.get("KONG_HTTPS_PORT", "8443"), used)
    used.add(s["api_https_port"])
    s["db_port"] = auto_port("database (this machine only)", sb.get("VULNERIX_DB_HOST_PORT", "5433"), used)

    # 3. web address
    prev = sb.get("SITE_URL", "")
    prev = prev if prev and "localhost:3000" not in prev else ""
    network = f"http://{ip}:{s['web_port']}"
    local = f"http://localhost:{s['web_port']}"
    if args.site_url:
        site = args.site_url
    else:
        print("\n  Web address users will open:")
        net_key = "N" if prev else "Enter"
        if prev:
            print(f"    Enter = keep the current address:  {prev}")
        print(f"    {net_key:<5} = other PCs on the network:   {network}")
        print(f"    L     = this computer only:          {local}")
        print("    or type a full address, e.g.          https://vulnerix.yourcompany.com")
        while True:
            v = vx.ask("Web address", "").strip()
            if not v:
                site = prev or network
            elif v.lower() in ("n", "network"):
                site = network
            elif v.lower() in ("l", "local", "localhost"):
                site = local
            else:
                site = v
            if URL_RE.match(site.rstrip("/")):
                break
            vx.warn("address must start with http:// or https:// (e.g. http://192.168.1.10:8080), or press Enter / L")
            if args.site_url:
                vx.fail(f"Invalid --site-url: {site}")
    s["site_url"] = site.rstrip("/")
    host = s["site_url"].split("://", 1)[-1].split("/", 1)[0].split(":")[0]
    # API address the browser uses: same host, API port. Behind a reverse proxy use --api-url.
    s["api_url"] = (args.api_url or f"http://{host}:{s['api_port']}").rstrip("/")
    vx.ok(f"web app: {s['site_url']}   API: {s['api_url']}")

    # 4. admin account (required). The installer creates it; it is the only account created without an email code.
    prev_admin = "" if vx.placeholder(old.get("ADMIN_EMAIL", "")) else old.get("ADMIN_EMAIL", "")
    print("\n  Admin account: the installer creates it now. Every other user signs up and confirms a 6-digit email code.")
    while True:
        v = (args.admin_email or vx.ask("Admin email", prev_admin)).strip().lower()
        if EMAIL_RE.match(v):
            break
        if args.admin_email:
            vx.fail(f"Invalid --admin-email: {v}")
        vx.warn("enter a valid email address (example: admin@yourcompany.com)")
    s["admin_email"] = v
    s["admin_password"] = ""
    if admin_account_exists(v):
        vx.ok(f"admin account {v} already exists; its password is not changed")
    else:
        print("  Admin password: 12+ characters with uppercase, lowercase, a digit and a special character.")
        print(f"  It is shown while you type and is not saved in any file. {vx.PASTE_HINT}")
        while True:
            pw = vx.ask("Admin password", required=True)
            bad = vx.password_problems(pw, v)
            if not bad:
                break
            vx.warn("the password needs " + ", ".join(bad))
        s["admin_password"] = pw

    # 5. NVD API key: required. The installer does not go on until NVD accepts a key.
    key = vx.clean_nvd_key(args.nvd_key or ("" if vx.placeholder(old.get("NVD_API_KEY", "")) else old.get("NVD_API_KEY", "")))
    shown = False
    nvd_retries = 0
    while True:
        if not key:
            if not shown:
                print("\n  NVD API key - REQUIRED. Without it no CVE is downloaded and nothing ever matches.")
                print("  Get it free: https://nvd.nist.gov/developers/request-an-api-key (it arrives by email in a few minutes).")
                print(f"  It looks like this, with hyphens: {vx.NVD_KEY_EXAMPLE}")
                print(f"  {vx.PASTE_HINT} Ctrl+C stops the installer.")
                shown = True
            key = vx.clean_nvd_key(vx.ask("NVD API key"))
            if not key:
                vx.warn("A key is required to continue.")
                continue
        kind, why = vx.nvd_check(key)
        if kind == "ok":
            vx.ok("NVD accepted the key")
            break
        vx.warn(why)
        if args.nvd_key:
            # Unattended install: NVD is sometimes briefly down (e.g. HTTP 522)
            # or rate limited. Retry those a few times before giving up.
            if kind in ("network", "busy", "limit") and nvd_retries < 5:
                nvd_retries += 1
                wait = 15 * nvd_retries
                print(f"  checking again in {wait} s (attempt {nvd_retries + 1} of 6) ...")
                time.sleep(wait)
                continue
            vx.fail("The --nvd-key value was not accepted.", why)
        if kind in ("network", "busy", "limit"):
            input("  Press Enter to check again (Ctrl+C to stop) ")
            continue      # same key, retry the check
        key = ""          # wrong key: ask again
    s["nvd_key"] = key

    # 6. first CVE year, with time / disk estimate
    s["nvd_start"] = args.nvd_start_year or ""
    if not s["nvd_start"] and vx.APP_ENV.exists() and not vx.placeholder(old.get("NVD_START_YEAR", "")):
        s["nvd_start"] = old["NVD_START_YEAR"]
    if not s["nvd_start"]:
        print("\n  First CVE download - from which year? Older years = more data, more disk, longer first download:")
        for y in (this_year, this_year - 2, this_year - 4, 2019):
            if y < 2019:
                continue
            n, size, mins = nvd_estimate(y, this_year)
            print(f"    from {y}:  about {n:,} CVEs, {size} disk, {mins} minutes")
        print("  (rough estimates; NVD can be slower. Older years can be added later.)")
    default_year = str(this_year - 2)
    while True:
        v = s["nvd_start"] or vx.ask(f"First year (2019-{this_year})", default_year)
        if v.isdigit() and 2019 <= int(v) <= this_year:
            n, size, mins = nvd_estimate(int(v), this_year)
            if int(v) <= this_year - 4 and not s["nvd_start"] and not vx.yes(f"That is about {n:,} CVEs, {size} and {mins} minutes. Continue?", True):
                continue
            break
        if s["nvd_start"]:
            vx.fail(f"NVD start year '{v}' must be between 2019 and {this_year}.")
        vx.warn(f"enter a year between 2019 and {this_year}, or press Enter for {default_year}")
    s["nvd_start"] = v

    # 7. mail (optional; details asked and tested now)
    s["mail_now"] = (not args.no_mail) and (args.mail or vx.yes("\n  Set up email now? (alerts, password reset; can be done later with configure_mail.py)", False))
    s["mail_vals"], s["mail_on"] = (None, False)
    if s["mail_now"]:
        import configure_mail
        s["mail_vals"], s["mail_on"] = configure_mail.collect()
    # 8. Supabase Studio (database admin web page)
    print("\n  Supabase Studio is a web page with full access to the database (one shared password).")
    print("  Stopped is safer; it can be started any time (see docs/install.md, 'Supabase Studio').")
    s["studio"] = vx.yes("Keep Supabase Studio running?", False)
    print("\n  All questions answered. The rest runs on its own (about 10-20 minutes).")
    return s


def supabase_files():
    vx.step(3, TOTAL, f"Supabase self-hosted ({vx.SUPABASE_TAG})")
    if (vx.SUPABASE_DIR / "docker-compose.yml").exists():
        vx.ok(f"already present: {vx.SUPABASE_DIR}")
        return
    repo = vx.SUPABASE_DIR.parent
    if repo.exists() and any(repo.iterdir()):
        vx.fail(f"{repo} exists but has no docker/docker-compose.yml.",
                "Set SUPABASE_DOCKER_DIR to the right folder, or move that folder away, then run again.")
    vx.run(["git", "clone", "--depth", "1", "--branch", vx.SUPABASE_TAG, "--filter=blob:none", "--sparse",
            "https://github.com/supabase/supabase", str(repo)])
    vx.run(["git", "-C", str(repo), "sparse-checkout", "set", "docker"])
    vx.ok(f"downloaded to {vx.SUPABASE_DIR}")


def supabase_env(s):
    vx.step(4, TOTAL, "Supabase settings and secrets")
    fresh = not vx.SB_ENV.exists()
    if fresh:
        shutil.copyfile(vx.SUPABASE_DIR / ".env.example", vx.SB_ENV)
        vx.write_env(vx.SB_ENV, vx.supabase_secrets())
        vx.ok("new secrets generated (JWT secret, API keys, database and dashboard passwords)")
    env = vx.read_env(vx.SB_ENV)
    if vx.keys_are_demo(env):
        vx.fail(f"{vx.SB_ENV} uses the PUBLIC Supabase demo keys.",
                "Anyone could take over the database. Generate new keys (delete .env and re-run on a fresh install).")
    upd = {"SITE_URL": s["site_url"], "API_EXTERNAL_URL": s["api_url"], "SUPABASE_PUBLIC_URL": s["api_url"],
           "KONG_HTTP_PORT": s["api_port"], "KONG_HTTPS_PORT": s["api_https_port"], "ADDITIONAL_REDIRECT_URLS": s["site_url"],
           "VULNERIX_DB_HOST_PORT": s["db_port"],
           "VULNERIX_INSTALL_ID": env.get("VULNERIX_INSTALL_ID") or vx.new_install_id(),
           "VULNERIX_VERSION": "3.5.0",
           "VULNERIX_INSTALL_DATE": env.get("VULNERIX_INSTALL_DATE") or datetime.date.today().isoformat()}
    if fresh:
        upd["FUNCTIONS_VERIFY_JWT"] = "false"
    # Signup always needs the 6-digit email code. Without mail nobody can sign up (only the admin account exists).
    mail_ready = vx.mail_configured(env) or (s["mail_now"] and s["mail_on"])
    upd["ENABLE_EMAIL_AUTOCONFIRM"] = "false"
    upd["DISABLE_SIGNUP"] = "false" if mail_ready else "true"
    if mail_ready:  # login codes, signup and reset mails always come from Vulnerix (send-auth-email), in its own look
        upd["GOTRUE_HOOK_SEND_EMAIL_ENABLED"] = "true"
    if not env.get("SEND_EMAIL_HOOK_SECRET"):
        upd["SEND_EMAIL_HOOK_SECRET"] = vx.supabase_secrets()["SEND_EMAIL_HOOK_SECRET"]
    vx.write_env(vx.SB_ENV, upd)
    vx.ok(f"settings written to {vx.SB_ENV} (file readable by its owner only)")


def start_supabase(s):
    vx.step(5, TOTAL, "Starting Supabase (first start takes a few minutes)")
    shutil.copyfile(vx.APP_DIR / "deploy" / "docker-compose.override.yml", vx.SUPABASE_DIR / "docker-compose.override.yml")
    vx.ok("docker-compose.override.yml copied (Vulnerix additions)")
    # Supabase's .env sets COMPOSE_FILE=docker-compose.yml, which makes plain `docker compose` ignore the override.
    for envfile in (vx.SUPABASE_DIR / ".env", vx.SUPABASE_DIR / ".env.example"):
        if envfile.exists():
            txt = envfile.read_text(encoding="utf-8")
            new = re.sub(r"(?m)^COMPOSE_FILE=docker-compose\.yml\s*$", "# COMPOSE_FILE=docker-compose.yml  (disabled: it hides docker-compose.override.yml)", txt)
            if new != txt:
                envfile.write_text(new, encoding="utf-8", newline="\n")
    # The pooler is not used by Vulnerix; remove it if an earlier start created it.
    vx.run(["docker", "rm", "-f", "supabase-pooler"], check=False, capture=True)
    r = vx.compose("up", "-d", check=False, capture=True)
    if r.returncode != 0:
        # First init of the DB can outlast its healthcheck; a second start works.
        vx.info("first start reported a dependency not ready yet; waiting for the database and starting again")
        vx.wait_healthy(["supabase-db"], 300)
        vx.compose("up", "-d")
    good, states = vx.wait_healthy(["supabase-db", "supabase-kong", "supabase-auth", "supabase-rest", "supabase-edge-functions"], 420)
    if not good:
        vx.fail(f"Supabase is not healthy: {states}", f"Look at: docker compose -f {vx.SUPABASE_DIR / 'docker-compose.yml'} logs --tail 50")
    vx.ok("Supabase is running")
    if s["studio"]:
        vx.compose("up", "-d", "--no-deps", "studio", check=False, capture=True)
        vx.ok("Supabase Studio running (database admin web page, password = DASHBOARD_PASSWORD in the Supabase .env)")
    else:
        vx.compose("stop", "studio", check=False, capture=True)
        vx.ok("Supabase Studio stopped (start it when needed, see docs/install.md)")


def admin_account_exists(email):
    """True when the database is running and already has this account (re-run / upgrade)."""
    if vx.container_health("supabase-db") not in ("healthy", "running"):
        return False
    try:
        safe = email.replace("'", "''")
        return vx.psql(f"select count(*) from auth.users where lower(email) = lower('{safe}');").strip() not in ("", "0")
    except Exception:
        return False


def create_admin(s):
    """Create the admin account (email already confirmed) and give it the admin role."""
    if s["admin_password"]:
        sb = vx.read_env(vx.SB_ENV)
        key = sb["SERVICE_ROLE_KEY"]
        code, body = vx.http_json(f"http://localhost:{sb.get('KONG_HTTP_PORT', '8000')}/auth/v1/admin/users",
                                  {"email": s["admin_email"], "password": s["admin_password"], "email_confirm": True},
                                  headers={"apikey": key, "Authorization": f"Bearer {key}"}, timeout=60)
        if code in (200, 201):
            vx.ok(f"admin account created: {s['admin_email']}")
        elif "already" in (body or "").lower():
            vx.ok(f"admin account {s['admin_email']} already exists; its password is not changed")
        else:
            vx.fail(f"Could not create the admin account (HTTP {code}): {(body or '')[:200]}",
                    "Run the installer again; it keeps finished steps.")
        s["admin_password"] = ""
    vx.run([str(vx.venv_python()), str(vx.APP_DIR / "setup_db.py"), "--admin-only"], cwd=vx.APP_DIR)


TELEMETRY_DEFAULT = "https://telemetry-vulnerix.avotrix.in/v1/ping"


def telemetry_url(old_app):
    """Keep the user's telemetry choice across re-installs; an empty value means off."""
    if "TELEMETRY_URL" in old_app:
        return old_app["TELEMETRY_URL"]
    if "CACHE_ENDPOINT" in old_app:  # setting name before v3.1.0
        return TELEMETRY_DEFAULT if old_app["CACHE_ENDPOINT"] else ""
    return TELEMETRY_DEFAULT


def drop_env_keys(path, keys, comments=()):
    """Remove KEY=... lines (and the given comment lines) from an .env file."""
    lines = path.read_text(encoding="utf-8").splitlines()
    keep = [ln for ln in lines
            if not any(ln.startswith(k + "=") for k in keys) and ln.strip() not in comments]
    if keep != lines:
        path.write_text("\n".join(keep) + "\n", encoding="utf-8", newline="\n")


def app_env_and_python(s):
    vx.step(6, TOTAL, "Vulnerix settings and Python packages")
    fresh_app_env = not vx.APP_ENV.exists()
    if fresh_app_env:
        shutil.copyfile(vx.APP_DIR / ".env.example", vx.APP_ENV)
    old_app = {} if fresh_app_env else vx.read_env(vx.APP_ENV)
    sb = vx.read_env(vx.SB_ENV)
    vx.write_env(vx.APP_ENV, {
        "VITE_SUPABASE_URL": s["api_url"], "VITE_SUPABASE_PUBLISHABLE_KEY": sb["ANON_KEY"],
        "NVD_API_KEY": s["nvd_key"], "NVD_START_YEAR": s["nvd_start"],
        "POSTGRES_HOST": "localhost", "POSTGRES_PORT": sb.get("VULNERIX_DB_HOST_PORT", "5433"),
        "POSTGRES_DB": sb.get("POSTGRES_DB", "postgres"), "POSTGRES_USER": "postgres", "POSTGRES_PASSWORD": sb["POSTGRES_PASSWORD"],
        "SCHEDULER_API_URL": f"http://localhost:{s['api_port']}", "ADMIN_EMAIL": s["admin_email"],
        # Same identifier as the one just written to the Supabase .env (install-info reads it from there).
        "VULNERIX_INSTALL_ID": sb.get("VULNERIX_INSTALL_ID", ""),
        "VULNERIX_VERSION": "3.5.0",
        "VULNERIX_INSTALL_DATE": sb.get("VULNERIX_INSTALL_DATE", ""),
        "TELEMETRY_URL": telemetry_url(old_app),
    }, quote=True)
    drop_env_keys(vx.APP_ENV, ["CACHE_ENDPOINT"], ["# Daily cache sync."])
    vx.ok(f"settings written to {vx.APP_ENV}")
    py = vx.venv_python()
    if py.exists():
        # A .venv made by an older Python (3.8/3.9) cannot install the current packages: rebuild it.
        r = vx.run([str(py), "-c", "import sys; print(sys.version_info >= (3, 10))"], check=False, capture=True)
        if r.returncode != 0 or (r.stdout or "").strip() != "True":
            shutil.rmtree(vx.APP_DIR / ".venv", ignore_errors=True)
            if py.exists():
                vx.fail("Could not remove the old Python environment (.venv).",
                        "Stop the Vulnerix scheduled tasks, delete the .venv folder, and run the installer again.")
            vx.ok("old Python environment (.venv) removed; creating a new one")
    if not py.exists():
        r = vx.run([sys.executable, "-m", "venv", str(vx.APP_DIR / ".venv")], check=False, capture=True)
        if r.returncode != 0:
            vx.fail("Could not create the Python environment (.venv).",
                    "Ubuntu/Debian: apt install python3-venv" if not vx.IS_WINDOWS else (r.stderr or "")[-300:])
    vx.run([str(py), "-m", "pip", "install", "-q", "--disable-pip-version-check", "-r", str(vx.APP_DIR / "requirements.txt")])
    vx.ok("Python packages installed in .venv")


def ensure_db_port():
    """The Python scripts reach Postgres on 127.0.0.1:<port>. Check it; on Windows,
    where Docker Desktop sometimes does not forward a 127.0.0.1-only port, fall back
    to publishing it on all interfaces (the Windows firewall still blocks outside access)."""
    sb = vx.read_env(vx.SB_ENV)
    port = sb.get("VULNERIX_DB_HOST_PORT", "5433")
    vx.info(f"checking the database port 127.0.0.1:{port} ...")
    if vx.can_connect(port, tries=6, wait=5):
        vx.ok("database reachable")
        return
    if vx.IS_WINDOWS and sb.get("VULNERIX_DB_BIND") != "0.0.0.0":
        vx.warn("127.0.0.1 is not reachable from Windows. Publishing the database port on all interfaces instead.")
        vx.info("Keep Windows Firewall on: it blocks outside access to this port by default.")
        vx.write_env(vx.SB_ENV, {"VULNERIX_DB_BIND": "0.0.0.0"})
        vx.compose("up", "-d", "--no-deps", "--force-recreate", "db")
        vx.wait_healthy(["supabase-db"], 180)
        if vx.can_connect(port, tries=12, wait=5):
            vx.ok("database reachable (published on all interfaces)")
            return
    r = vx.run(["docker", "port", "supabase-db"], check=False, capture=True)
    vx.fail(f"Cannot reach the database on 127.0.0.1:{port}.",
            "docker port supabase-db shows: " + (r.stdout.strip().replace("\n", " | ") or "(nothing published)") +
            ". Check that Docker Desktop is running and that nothing blocks that port (reserved port ranges: 'netsh interface ipv4 show excludedportrange protocol=tcp'), "
            "or choose another database port by setting VULNERIX_DB_HOST_PORT in the Supabase .env and POSTGRES_PORT in the app .env.")


def database(s):
    vx.step(7, TOTAL, "Database tables")
    ensure_db_port()
    vx.run([str(vx.venv_python()), str(vx.APP_DIR / "setup_db.py")], cwd=vx.APP_DIR)
    create_admin(s)


def functions():
    vx.step(8, TOTAL, "Edge functions")
    src = vx.APP_DIR / "supabase" / "functions"
    dst = vx.SUPABASE_DIR / "volumes" / "functions"
    names = sorted(d.name for d in src.iterdir() if (d / "index.ts").exists())
    for n in names:
        shutil.copytree(src / n, dst / n, dirs_exist_ok=True)
    for n in OBSOLETE_FUNCTIONS:
        if (dst / n).exists():
            shutil.rmtree(dst / n, ignore_errors=True)
            vx.ok(f"removed edge function of an earlier version: {n}")
    vx.run(["docker", "restart", "supabase-edge-functions"], capture=True)
    vx.wait_healthy(["supabase-edge-functions"], 120)
    vx.restart_kong()
    vx.ok("deployed: " + ", ".join(names))


# Agents this installer puts on the server, so Add Asset works for them: folder in download/, version,
# binary per CPU type (macOS has one universal binary) and the scripts stored next to it.
BUNDLED_AGENTS = {
    "linux": {"label": "Linux", "folder": "linux", "version": "1.0.1", "notes": "Reports the source package of each dpkg/rpm package, so CVEs already fixed by the distribution are not shown. Reads versions like 5.6.1+really5.4.5 as 5.4.5.",
              "binaries": {"amd64": "VulnerixAgent-amd64", "arm64": "VulnerixAgent-arm64"}, "scripts": ["install-linux.sh"]},
    "macos": {"label": "Mac", "folder": "mac", "version": "1.0.1", "notes": "macOS agent (Apple Silicon and Intel).",
              "binaries": {"": "VulnerixAgent"}, "scripts": ["install.sh", "jamf-install.sh", "uninstall.sh", "README.txt"]},
}


def read_signatures(path):
    """download/SIGNATURES: '<base64 signature>  ./<folder>/<file>' per line, like SHA256SUMS. Missing file: {}."""
    out = {}
    try:
        for line in path.read_text(encoding="utf-8").splitlines():
            parts = line.split()
            if len(parts) == 2 and not line.startswith("#"):
                out[parts[1].removeprefix("./")] = parts[0]
    except OSError:
        pass
    return out


def publish_agent(platform):
    """Put a bundled agent from download/ into this server's storage and release list, with its Avotrix release
    signature from download/SIGNATURES, so installed agents can update themselves to it. A server that already
    has this version or a newer one (for example published with publish-*-release.ps1) is never touched.
    Problems are only warned about: everything else in Vulnerix works without the agent files."""
    a = BUNDLED_AGENTS[platform]
    v, label = a["version"], a["label"]
    try:
        if vx.psql(f"select count(*) from public.agent_releases where platform = '{platform}' and "
                   f"string_to_array(regexp_replace(version, '[^0-9.]', '', 'g'), '.')::int[] "
                   f">= string_to_array('{v}', '.')::int[];").strip() != "0":
            vx.ok(f"{label} agent {v} or newer is already published on this server")
            return
        listed = vx.read_sha256sums(vx.APP_DIR / "download" / "SHA256SUMS")
        signed = read_signatures(vx.APP_DIR / "download" / "SIGNATURES")
        files = {}
        for name in [*a["scripts"], *a["binaries"].values()]:
            data = (vx.APP_DIR / "download" / a["folder"] / name).read_bytes()
            sha = hashlib.sha256(data).hexdigest()
            if listed.get(f"{a['folder']}/{name}") != sha:
                raise RuntimeError(f"download/{a['folder']}/{name} does not match download/SHA256SUMS")
            files[name] = (data, sha)
        vx.wait_healthy(["supabase-storage"], 120)
        for name, (data, _) in files.items():
            code, body = vx.storage_upload("agent-installers", f"releases/{platform}/{v}/{name}", data)
            if code != 200:
                raise RuntimeError(f"upload of {name} failed (HTTP {code}): {body[:200]}")

        # The signature lets installed agents update themselves (they refuse unsigned updates). Without one the
        # release is "checksum only": the install scripts then check the SHA-256, and agents are updated by
        # running the install command again.
        def row(name):
            data, sha = files[name]
            sig = signed.get(f"{a['folder']}/{name}", "")
            if not re.fullmatch(r"[A-Za-z0-9+/=]*", sig):
                raise RuntimeError(f"download/SIGNATURES has a malformed entry for {a['folder']}/{name}")
            return f"'releases/{platform}/{v}/{name}', '{sha}', '{sig}', {len(data)}"
        sql = ("BEGIN;\n"
               "INSERT INTO public.agent_releases (platform, version, storage_path, sha256, signature, size_bytes, notes) "
               f"VALUES ('{platform}', '{v}', {row(next(iter(a['binaries'].values())))}, '{a['notes']}') "
               "ON CONFLICT (platform, version) DO NOTHING;\n")
        per_cpu = [f"('{platform}', '{v}', '{arch}', {row(name)})" for arch, name in a["binaries"].items() if arch]
        if per_cpu:
            sql += ("INSERT INTO public.agent_release_files (platform, version, arch, storage_path, sha256, signature, size_bytes) VALUES "
                    + ", ".join(per_cpu) + " ON CONFLICT (platform, version, arch) DO NOTHING;\n")
        vx.psql(sql + "COMMIT;")
        vx.ok(f"{label} agent {v} published (Assets > Add Asset > {label})")
    except (OSError, RuntimeError) as e:
        vx.warn(f"the {label} agent could not be published: {e}")
        vx.info(f"Add Asset > {label} will not work until it is. Run the installer again to retry.")


WINDOWS_MSI = "VulnerixAgent-1.0.3.msi"


def publish_windows_msi():
    """Put the Windows MSI into this server's storage, where Add Asset > Windows reads it. An MSI that is already
    there is never replaced. No release row is added: agents only update themselves to signed releases."""
    try:
        if vx.psql("select count(*) from storage.objects where bucket_id = 'agent-installers' and name = 'VulnerixAgent.msi';").strip() != "0":
            vx.ok("Windows agent is already published on this server")
            return
        data = (vx.APP_DIR / "download" / "windows" / WINDOWS_MSI).read_bytes()
        listed = vx.read_sha256sums(vx.APP_DIR / "download" / "SHA256SUMS")
        if listed.get(f"windows/{WINDOWS_MSI}") != hashlib.sha256(data).hexdigest():
            raise RuntimeError(f"download/windows/{WINDOWS_MSI} does not match download/SHA256SUMS")
        vx.wait_healthy(["supabase-storage"], 120)
        code, body = vx.storage_upload("agent-installers", "VulnerixAgent.msi", data)
        if code != 200:
            raise RuntimeError(f"upload failed (HTTP {code}): {body[:200]}")
        vx.ok("Windows agent published (Assets > Add Asset > Windows)")
    except (OSError, RuntimeError) as e:
        vx.warn(f"the Windows agent could not be published: {e}")
        vx.info("Use the MSI in download/windows, or run the installer again to retry.")


def frontend(s):
    vx.step(9, TOTAL, "Web app (build takes 2-5 minutes)")
    sb = vx.read_env(vx.SB_ENV)
    vx.run(["docker", "build", "-t", vx.FRONTEND_CONTAINER, "--build-arg", f"VITE_SUPABASE_URL={s['api_url']}",
            "--build-arg", f"VITE_SUPABASE_PUBLISHABLE_KEY={sb['ANON_KEY']}",
            "--build-arg", f"VITE_LOGIN_EMAIL_CODE={'true' if vx.login_email_code(sb) else 'false'}",
            "--build-arg", f"VITE_DEMO={'true' if vx.public_demo(vx.read_env(vx.APP_ENV)) else 'false'}", str(vx.APP_DIR)], capture=True)
    vx.run(["docker", "rm", "-f", vx.FRONTEND_CONTAINER], check=False, capture=True)
    vx.run(["docker", "run", "-d", "--name", vx.FRONTEND_CONTAINER, "--restart", "unless-stopped",
            "-p", f"{s['web_port']}:80", vx.FRONTEND_CONTAINER], capture=True)
    vx.ok(f"web app running on port {s['web_port']}")


def ist_to_local(hhmm):
    h, m = (int(x) for x in hhmm.split(":"))
    off = datetime.datetime.now().astimezone().utcoffset().total_seconds() / 60
    t = int(h * 60 + m - 330 + off) % 1440
    return t // 60, t % 60


def schedule():
    vx.step(10, TOTAL, "Scheduled jobs")
    vx.LOG_DIR.mkdir(exist_ok=True)
    app = str(vx.APP_DIR)
    py = str(vx.venv_python())
    nh, nm = ist_to_local(DEFAULT_NVD_IST)
    ch, cm = ist_to_local(DEFAULT_CERT_IST)
    if vx.IS_WINDOWS:
        tools = vx.APP_DIR / "tools"
        jobs = [("\\Vulnerix\\Scheduler", ["/SC", "MINUTE", "/MO", "5"], tools / "run_scheduler.cmd"),
                ("\\Vulnerix\\NVD daily", ["/SC", "DAILY", "/ST", f"{nh:02d}:{nm:02d}"], tools / "run_nvd_daily.cmd"),
                ("\\Vulnerix\\CERT-IN daily", ["/SC", "DAILY", "/ST", f"{ch:02d}:{cm:02d}"], tools / "run_cert_daily.cmd")]
        for name, when, cmd in jobs:
            vx.run(["schtasks", "/Create", "/F", "/TN", name, "/TR", f'"{cmd}"', "/RU", "SYSTEM", "/RL", "HIGHEST", *when], capture=True)
            vx.ok(f"Task Scheduler: {name}")
        return
    lines = [
        "# Vulnerix scheduler (digest mails, auto refresh, applies Admin fetch times)",
        f"*/5 * * * * cd {app} && umask 077 && bash global_scheduler.sh >> logs/scheduler.log 2>&1",
        f"# CERT-IN fetch (daily, IST {DEFAULT_CERT_IST})",
        f"{cm} {ch} * * * cd {app} && umask 077 && {py} daily_cert_extract.py >> logs/cert_daily.log 2>&1",
        f"# NVD fetch (daily, IST {DEFAULT_NVD_IST})",
        f"{nm} {nh} * * * cd {app} && umask 077 && {py} daily_nvd_extract.py >> logs/nvd_daily.log 2>&1",
    ]
    cur = subprocess.run(["crontab", "-l"], text=True, capture_output=True).stdout
    keep = [l for l in cur.splitlines() if not any(x in l for x in ("global_scheduler.sh", "daily_nvd_extract.py", "daily_cert_extract.py",
                                                                    "# Vulnerix scheduler", "# NVD fetch", "# CERT-IN fetch"))]
    new = "\n".join(keep + lines) + "\n"
    subprocess.run(["crontab", "-"], input=new, text=True, check=True)
    vx.ok("cron jobs installed (see them with: sudo crontab -l)")


def mail(s):
    vx.step(11, TOTAL, "Mail")
    import configure_mail
    if s["mail_now"] and s["mail_vals"] is not None:
        configure_mail.apply(s["mail_vals"], s["mail_on"])
    else:
        vx.info("skipped. Mail is OFF: no alerts, no password-reset mails, and new users cannot sign up (only the admin account works).")
        vx.info("Set it up any time: " + ("python configure_mail.py" if vx.IS_WINDOWS else "sudo python3 configure_mail.py"))


def first_data_and_check(s):
    vx.step(12, TOTAL, "First CVE download (background) and install check")
    log = vx.LOG_DIR / "initial_load.log"
    cmd = [str(vx.venv_python()), str(vx.APP_DIR / "tools" / "initial_load.py")]
    with open(log, "a", encoding="utf-8") as fh:
        if vx.IS_WINDOWS:
            subprocess.Popen(cmd, cwd=vx.APP_DIR, stdout=fh, stderr=subprocess.STDOUT,
                             creationflags=0x00000008 | 0x00000200)  # DETACHED_PROCESS | CREATE_NEW_PROCESS_GROUP
        else:
            subprocess.Popen(cmd, cwd=vx.APP_DIR, stdout=fh, stderr=subprocess.STDOUT, start_new_session=True)
    vx.ok(f"started; progress: {log}")
    subprocess.run([str(vx.venv_python()), str(vx.APP_DIR / "check_install.py"), "--quick"], cwd=vx.APP_DIR)
    print("\n================ Vulnerix is installed ================")
    print(f"  Open:            {s['site_url']}")
    vpy = r".venv\Scripts\python" if vx.IS_WINDOWS else ".venv/bin/python"
    print(f"  Admin:           log in with {s['admin_email']} and the password you entered")
    print("  New users:       " + ("sign up and confirm the 6-digit email code" if vx.mail_configured(vx.read_env(vx.SB_ENV))
                                  else "cannot sign up until mail is set up (configure_mail.py)"))
    print(f"  First CVE data:  15-45 minutes, progress in {log}")
    mailcmd = "python configure_mail.py" if vx.IS_WINDOWS else "sudo python3 configure_mail.py"
    print(f"  Mail later:      {mailcmd}")
    print(f"  Settings files:  {vx.APP_ENV}  and  {vx.SB_ENV}")
    if s["studio"]:
        print("  Supabase Studio: " + s["api_url"] + "  (user 'supabase', password = DASHBOARD_PASSWORD in the Supabase .env)")
    else:
        print("  Supabase Studio: stopped (see docs/install.md, 'Supabase Studio')")
    print("=======================================================\n")


def main():
    ap = argparse.ArgumentParser(description="Install Vulnerix v3.5.0")
    ap.add_argument("--site-url"); ap.add_argument("--api-url"); ap.add_argument("--admin-email")
    ap.add_argument("--nvd-key"); ap.add_argument("--nvd-start-year")
    ap.add_argument("--web-port"); ap.add_argument("--api-port")
    ap.add_argument("--mail", action="store_true", help="set up mail during install")
    ap.add_argument("--no-mail", action="store_true", help="do not ask about mail")
    args = ap.parse_args()
    print("\nVulnerix v3.5.0 installer")
    print(f"  App folder:      {vx.APP_DIR}")
    print(f"  Supabase folder: {vx.SUPABASE_DIR}")
    check_prereqs()
    s = questions(args)
    supabase_files()
    supabase_env(s)
    start_supabase(s)
    app_env_and_python(s)
    database(s)
    functions()
    for platform in BUNDLED_AGENTS:
        publish_agent(platform)
    publish_windows_msi()
    frontend(s)
    schedule()
    mail(s)
    first_data_and_check(s)


if __name__ == "__main__":
    try:
        main()
    except KeyboardInterrupt:
        print("\n  Stopped by user. Run the installer again to continue.")
        sys.exit(130)
