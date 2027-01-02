#!/usr/bin/env python3
"""End-to-end smoke test of a running Vulnerix install. Used by deploy/dev/redeploy.sh.

  smoke_test.py <path to supabase/docker/.env>

Environment: VX_WEB_URL, VX_API_URL (as this machine reaches them), VX_PUBLIC_API_URL (the address
baked into the web app), VX_ADMIN_EMAIL, VX_ADMIN_PASSWORD. Prints PASS / FAIL per check, never secrets.
Exit code 1 when any check fails.
"""
import hashlib
import json
import os
import platform
import re
import subprocess
import sys
import tempfile
import time
import urllib.error
import urllib.request
from pathlib import Path

results = []


def bundled_version(platform):
    """Version of the agent this checkout ships (BUNDLED_AGENTS in install.py), so the check follows agent updates."""
    text = (Path(__file__).resolve().parents[2] / "install.py").read_text(encoding="utf-8")
    m = re.search(r'"' + re.escape(platform) + r'": \{[^}]*?"version": "([^"]+)"', text)
    return m.group(1) if m else ""


def rec(ok, name, note=""):
    results.append(ok)
    print(f"  {'PASS' if ok else 'FAIL'}  {name}" + (f"  ({note})" if note else ""), flush=True)


def http(url, data=None, headers=None, timeout=30):
    body = json.dumps(data).encode() if data is not None else None
    req = urllib.request.Request(url, data=body, headers={"Content-Type": "application/json", **(headers or {})})
    try:
        with urllib.request.urlopen(req, timeout=timeout) as r:
            return r.status, r.read().decode("utf-8", "replace")
    except urllib.error.HTTPError as e:
        return e.code, e.read().decode("utf-8", "replace")
    except Exception as e:  # connection refused, timeout
        return 0, str(e)


def read_env(path):
    vals = {}
    for line in Path(path).read_text(encoding="utf-8").splitlines():
        m = re.match(r"^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=(.*)$", line)
        if m:
            vals[m.group(1)] = m.group(2).strip().strip('"').strip("'")
    return vals


def linux_agent(api, uh):
    """The whole Add Asset > Linux path: script, download for both CPU types, then a real agent run that enrolls."""
    base = f"{api}/functions/v1/agent-api"
    code, script = http(f"{base}/api/agent/v1/install-linux")
    rec(code == 200 and "verify_agent" in script and "__VX_URL__" not in script, "Linux install command returns the installer", f"HTTP {code}")
    code, body = http(f"{api}/rest/v1/tenants?select=id&limit=1", headers=uh)
    tenants = json.loads(body) if code == 200 else []
    code, body = http(f"{api}/rest/v1/rpc/create_enrollment_token",
                      {"p_tenant_id": tenants[0]["id"] if tenants else None, "p_label": "smoke test", "p_expires_at": None, "p_max_uses": 1}, headers=uh)
    token = json.loads(body).get("token", "") if code == 200 else ""
    rec(bool(token), "enrollment token created", f"HTTP {code}")
    if not token:
        return
    binary = b""
    for arch in ("amd64", "arm64"):
        req = urllib.request.Request(f"{base}/api/agent/v1/installer", data=json.dumps({"platform": "linux", "arch": arch}).encode(),
                                     headers={"Content-Type": "application/json", "Authorization": f"Bearer {token}"})
        try:
            with urllib.request.urlopen(req, timeout=120) as r:
                data, want, note = r.read(), r.headers.get("x-vulnerix-sha256"), f"HTTP {r.status}, version {r.headers.get('x-vulnerix-version')}"
        except Exception as e:
            data, want, note = b"", "", str(e)
        rec(bool(data) and hashlib.sha256(data).hexdigest() == want, f"Linux agent downloads with the right checksum ({arch})", note)
        if arch == "amd64":
            binary = data
    if platform.machine() not in ("x86_64", "AMD64") or not binary:
        return
    # The agent only runs as root, which this user is not: run it in a throwaway container (the web app's
    # image, already on this host). Nothing is installed on the host itself.
    script = ("mkdir -p /tmp/vx/etc/vulnerix/agent /tmp/vx/var/log/vulnerix && cat > /tmp/vx/etc/vulnerix/agent/config.json && "
              "VX_ROOT=/tmp/vx /VulnerixAgent -once; echo exit code $?; tail -n 4 /tmp/vx/var/log/vulnerix/agent.log")
    with tempfile.TemporaryDirectory() as tmp:
        exe = Path(tmp, "VulnerixAgent")
        exe.write_bytes(binary)
        exe.chmod(0o755)
        try:
            r = subprocess.run(["docker", "run", "--rm", "-i", "--network", "host", "-v", f"{exe}:/VulnerixAgent:ro",
                                "--entrypoint", "sh", "vulnerix-frontend", "-c", script],
                               input=json.dumps({"serverUrl": base, "enrollToken": token, "allowInsecureHttp": True}),
                               capture_output=True, text=True, timeout=180)
            note = re.sub(r"vx_(enr|agt)_[\w-]+", r"vx_\1_***", " | ".join((r.stdout + r.stderr).split("\n")))[-600:]
        except subprocess.TimeoutExpired:
            note = "timed out"
    code, body = http(f"{api}/rest/v1/agents?select=os_name,agent_version,last_inventory_at", headers=uh)
    want = bundled_version("linux")
    rows = [a for a in json.loads(body) if a.get("agent_version") == want] if code == 200 else []
    rec(bool(rows), "Linux agent enrolls and appears under Assets", f"{note}, HTTP {code}, {rows[0] if rows else body[:200]}")


def mac_agent(api, uh):
    """Add Asset > Mac builds its zip in the browser from these files, read as the signed-in user."""
    code, body = http(f"{api}/rest/v1/rpc/agent_latest_release", {"p_platform": "macos"}, headers=uh)
    rel = (json.loads(body) if code == 200 else None) or {}
    rec(bool(rel), "Mac agent is published", f"HTTP {code}, version {rel.get('version', '?')}")
    if not rel:
        return
    folder, binary = rel["storage_path"].rsplit("/", 1)
    bad = []
    for name in (binary, "install.sh", "jamf-install.sh", "uninstall.sh", "README.txt"):
        req = urllib.request.Request(f"{api}/storage/v1/object/authenticated/agent-installers/{folder}/{name}", headers=uh)
        try:
            with urllib.request.urlopen(req, timeout=120) as r:
                data = r.read()
        except Exception as e:
            bad.append(f"{name}: {e}")
            continue
        if not data or (name == binary and hashlib.sha256(data).hexdigest() != rel["sha256"]):
            bad.append(f"{name}: wrong content")
    rec(not bad, "Mac install files download with the right checksum", "; ".join(bad) or "5 files")


def windows_agent(api, uh):
    """Add Asset > Windows asks for a signed link to the MSI, then downloads it."""
    code, body = http(f"{api}/storage/v1/object/sign/agent-installers/VulnerixAgent.msi", {"expiresIn": 60}, headers=uh)
    link = json.loads(body).get("signedURL", "") if code == 200 else ""
    want = ""
    for line in (Path(__file__).resolve().parents[2] / "download" / "SHA256SUMS").read_text().splitlines():
        if line.endswith(".msi"):
            want = line.split()[0]
    got = ""
    if link:
        try:
            with urllib.request.urlopen(f"{api}/storage/v1{link}", timeout=120) as r:
                got = hashlib.sha256(r.read()).hexdigest()
        except Exception as e:
            got = str(e)
    rec(bool(want) and got == want, "Windows MSI downloads with the right checksum", f"HTTP {code}")


def support_dates(api, uh):
    """Downloads the real end-of-support data with the installed copy and asks the API about old versions."""
    app = Path(sys.executable).parents[2]  # <app>/.venv/bin/python
    run = subprocess.run([sys.executable, "support_dates.py", "--force"], cwd=app, capture_output=True, text=True, timeout=180)
    rec(run.returncode == 0, "end-of-support dates download", (run.stdout + run.stderr).strip().splitlines()[-1:] or "")
    rpc = f"{api}/rest/v1/rpc"
    code, body = http(f"{rpc}/support_status", {"p_slugs": ["php"], "p_version": "8.1.2"}, headers=uh)
    rec(code == 200 and [r["status"] for r in json.loads(body)] == ["ended"], "PHP 8.1 is shown as no longer supported", f"HTTP {code}")
    code, body = http(f"{rpc}/support_status_os", {"p_name": "Microsoft Windows 10 Pro", "p_release": "22H2"}, headers=uh)
    rec(code == 200 and [r["status"] for r in json.loads(body)] == ["ended"], "Windows 10 is shown as no longer supported", f"HTTP {code}")
    for vendor, name, slug in (("Microsoft", "SharePoint", "sharepoint"), ("Portainer", "Portainer", "portainer")):
        code, body = http(f"{rpc}/support_slugs", {"p_vendor": vendor, "p_product": name}, headers=uh)
        rec(code == 200 and json.loads(body) == [slug], f"support dates found for {vendor} {name}", f"HTTP {code}")
    for fn in ("tech_stack_support", "asset_os_support"):
        code, _ = http(f"{rpc}/{fn}", {}, headers=uh)
        rec(code == 200, f"{fn} answers a logged-in user", f"HTTP {code}")


def os_updates(api, uh):
    """After the real NVD download: latest Windows and macOS builds are known, and the API answers."""
    code, body = http(f"{api}/rest/v1/os_updates?select=system,label,released,cves&order=released.desc,system&limit=1000", headers=uh)
    rows = json.loads(body) if code == 200 else []
    top = {}
    for r in rows:
        key = [int(n) for n in re.findall(r"\d+", r["label"])]
        if r["system"] not in top or key > top[r["system"]][0]:
            top[r["system"]] = (key, f"{r['label']} {r['released']} {r['cves']} CVEs")
    rec(code == 200, "known Windows and macOS updates can be read", f"{len(rows)} updates, latest: " + "; ".join(f"{s} = {v[1]}" for s, v in sorted(top.items())))
    code, _ = http(f"{api}/rest/v1/rpc/asset_os_updates", {}, headers=uh)
    rec(code == 200, "asset_os_updates answers a logged-in user", f"HTTP {code}")
    code, _ = http(f"{api}/rest/v1/rpc/refresh_os_updates", {}, headers=uh)
    rec(code in (401, 403, 404), "a normal user cannot start the refresh", f"HTTP {code}")


def downloads(api, uh, anon_headers):
    """Runs both daily downloads against the real NVD and CERT-In sites and reads the state the admin sees."""
    app = Path(sys.executable).parents[2]
    for script in ("daily_cert_extract.py", "daily_nvd_extract.py"):
        try:
            run = subprocess.run([sys.executable, script], cwd=app, capture_output=True, text=True, timeout=900)
            tail = " | ".join((run.stdout + run.stderr).strip().splitlines()[-6:])[-700:]
            rec(run.returncode == 0, f"{script} completes", tail)
        except subprocess.TimeoutExpired:
            rec(False, f"{script} completes", "timed out")
    # This install starts at the current year. Counting from last year makes 30 days of CVEs look missing early in
    # January: the first run must load them, and the second must then agree with NVD's own count.
    env = {**os.environ, "NVD_START_YEAR": str(time.gmtime().tm_year - 1)}
    checks = []
    for _ in range(2):
        try:
            run = subprocess.run([sys.executable, "daily_nvd_extract.py"], cwd=app, env=env, capture_output=True, text=True, timeout=900)
            checks.append([line for line in run.stdout.splitlines() if "Check:" in line or "missing" in line or "ERROR" in line])
        except subprocess.TimeoutExpired:
            checks.append(["timed out"])
    rec(len(checks[1]) == 1 and "Check:" in checks[1][0], "stored CVEs agree with NVD's own count", str(checks))
    code, body = http(f"{api}/rest/v1/rpc/download_health", {}, headers=uh)
    states = {r["source"]: r["state"] for r in json.loads(body)} if code == 200 else {}
    rec(states == {"nvd": "ok", "cert_in": "ok"}, "admin sees both downloads as complete", f"HTTP {code}, {states}")
    code, body = http(f"{api}/rest/v1/rpc/download_health", {}, headers=anon_headers)
    rec(code in (401, 403), "download state is closed to visitors", f"HTTP {code}")
    code, body = http(f"{api}/rest/v1/rpc/claim_download_alerts", {}, headers=uh)
    rec(code in (401, 403), "a user cannot claim the alert mails", f"HTTP {code}")


def main():
    sb = read_env(sys.argv[1])
    anon = sb.get("ANON_KEY", "")
    web = os.environ["VX_WEB_URL"].rstrip("/")
    api = os.environ["VX_API_URL"].rstrip("/")
    public_api = os.environ.get("VX_PUBLIC_API_URL", "").rstrip("/")
    email, pw = os.environ["VX_ADMIN_EMAIL"], os.environ["VX_ADMIN_PASSWORD"]
    print("\nVulnerix smoke test")

    # Web app: page, built JavaScript, address baked into the build, SPA deep links.
    code, page = http(f"{web}/")
    rec(code == 200 and 'id="root"' in page, "web app serves the page", f"HTTP {code}")
    # Vite's assetsDir is "static" in this repo, so don't assume /assets/.
    scripts = re.findall(r'<script[^>]+src="(/[^"]+\.js)"', page)
    if scripts:
        code, js = http(f"{web}{scripts[0]}")
        rec(code == 200 and len(js) > 1000, "web app JavaScript bundle loads", f"HTTP {code}, {len(js) // 1024} KB")
        if public_api:
            # The address can sit in a split chunk: also look in preloaded chunks.
            found = public_api in js
            for extra in re.findall(r'<link[^>]+href="(/[^"]+\.js)"', page)[:10]:
                if found:
                    break
                found = public_api in http(f"{web}{extra}")[1]
            rec(found, "web app is built with the right API address", public_api)
    else:
        rec(False, "web app JavaScript bundle loads", "no <script src=...js> in the page")
    code, deep = http(f"{web}/dashboard")
    rec(code == 200 and 'id="root"' in deep, "deep links open the app (SPA routing)", f"HTTP {code}")
    # /assets/<id> is an app route (an asset's page); the web server must not
    # treat it as a folder of files and answer with its own bare 404.
    code, deep = http(f"{web}/assets/agt_smoke_test")
    rec(code == 200 and 'id="root"' in deep, "asset page link opens the app", f"HTTP {code}")

    # API gateway and auth.
    h = {"apikey": anon}
    code, _ = http(f"{api}/auth/v1/health", headers=h)
    rec(code == 200, "auth service healthy through the API gateway", f"HTTP {code}")
    # The OpenAPI root (/rest/v1/) is closed to the public key in current
    # Supabase, so ask PostgREST for one table row instead. RLS may give an
    # empty list or a refusal: either is an answer from PostgREST.
    code, body = http(f"{api}/rest/v1/nvd_cves?select=cve_id&limit=1", headers={**h, "Authorization": f"Bearer {anon}"})
    rec(code in (200, 401, 403) and body.lstrip()[:1] in ("[", "{"), "REST API answers", f"HTTP {code}")

    # Admin login, then calls as that user.
    token = ""
    for _ in range(3):  # GoTrue can need a moment right after start
        code, body = http(f"{api}/auth/v1/token?grant_type=password", {"email": email, "password": pw}, headers=h)
        if code == 200:
            token = json.loads(body).get("access_token", "")
            break
        time.sleep(5)
    rec(bool(token), "admin can log in", f"HTTP {code}")
    if token:
        uh = {**h, "Authorization": f"Bearer {token}"}
        code, body = http(f"{api}/rest/v1/user_roles?select=role", headers=uh)
        roles = [r.get("role") for r in json.loads(body)] if code == 200 else []
        rec("admin" in roles, "logged-in admin has the admin role", f"HTTP {code}, roles={roles}")
        code, body = http(f"{api}/functions/v1/install-info", {}, headers=uh, timeout=60)
        ver = json.loads(body).get("version", "") if code == 200 else ""
        rec(code == 200, "edge function install-info answers a logged-in user", f"HTTP {code}, version {ver or '?'}")
        code, _ = http(f"{api}/rest/v1/nvd_cves?select=cve_id&limit=1", headers=uh)
        rec(code == 200, "CVE table readable by a logged-in user", f"HTTP {code}")
        code, body = http(f"{api}/rest/v1/rpc/profile_plan_usage", {}, headers=uh)
        limit = json.loads(body).get("asset_limit") if code == 200 else None
        rec(limit == 25, "Free plan allows 25 assets", f"HTTP {code}, limit {limit}")
        support_dates(api, uh)
        downloads(api, uh, {**h, "Authorization": f"Bearer {anon}"})
        os_updates(api, uh)
        linux_agent(api, uh)
        mac_agent(api, uh)
        windows_agent(api, uh)

    fails = results.count(False)
    print(f"\n  {results.count(True)} passed, {fails} failed")
    sys.exit(1 if fails else 0)


if __name__ == "__main__":
    main()
