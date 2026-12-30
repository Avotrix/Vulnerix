#!/usr/bin/env python3
"""Check a Vulnerix install. Read-only, prints PASS / WARN / FAIL per line, never prints secrets.

  Linux:   sudo .venv/bin/python check_install.py
  Windows: .venv\\Scripts\\python check_install.py
  --quick  skip the checks that need CVE data (used right after install)
"""
import argparse
import subprocess
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent / "tools"))
import vxlib as vx  # noqa: E402

results = []


def rec(status, name, note=""):
    results.append(status)
    print(f"  {status:4}  {name}" + (f"  ({note})" if note else ""), flush=True)


def check(name, cond, note_ok="", note_bad="", warn_only=False):
    rec("PASS" if cond else ("WARN" if warn_only else "FAIL"), name, note_ok if cond else note_bad)
    return cond


def q(sql):
    try:
        return vx.psql(sql).strip()
    except Exception as e:
        return f"ERROR {e}"


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--quick", action="store_true")
    args = ap.parse_args()
    print("\nVulnerix install check")

    sb, app = vx.read_env(vx.SB_ENV), vx.read_env(vx.APP_ENV)
    check("Supabase .env present", bool(sb), str(vx.SB_ENV), f"missing: {vx.SB_ENV}")
    check("Vulnerix .env present", bool(app), str(vx.APP_ENV), f"missing: {vx.APP_ENV}")
    check("Supabase keys are NOT the public demo keys", sb and not vx.keys_are_demo(sb), "", "demo keys: anyone can take over the database")

    for c in ("supabase-db", "supabase-kong", "supabase-auth", "supabase-rest", "supabase-edge-functions", vx.FRONTEND_CONTAINER):
        st = vx.container_health(c)
        check(f"container {c}", st in ("healthy", "running"), st, st)

    r = subprocess.run(["docker", "port", "supabase-db"], text=True, capture_output=True)
    binds = [l.split("->")[-1].strip() for l in r.stdout.splitlines() if "->" in l]
    local_only = bool(binds) and all(b.startswith("127.0.0.1:") for b in binds)
    check("database port only on 127.0.0.1", local_only, ", ".join(binds),
          (", ".join(binds) or "not published") + (" (Windows fallback: keep Windows Firewall on)" if vx.IS_WINDOWS and binds else ""),
          warn_only=vx.IS_WINDOWS and bool(binds))
    check("connection pooler not running (not used by Vulnerix)", vx.container_health("supabase-pooler") == "missing", warn_only=True,
          note_bad="started with --profile pooler; keep its ports private")

    files = sorted(p.name for p in (vx.APP_DIR / "supabase" / "migrations").glob("*.sql"))
    done = set(q("select name from public.vulnerix_schema_migrations;").split())
    missing = [f for f in files if f not in done]
    check(f"all {len(files)} migrations applied", not missing, "", "pending: " + ", ".join(missing[:5]))
    over = q("select proname from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' "
             "and proname in ('match_nvd_cves','get_ai_key_meta','match_nvd_cves_v2') group by proname having count(*)>1;")
    check("no duplicate (overloaded) functions", over == "", "", over)
    objs = q("select string_agg(x, ',') from unnest(array['ai_remediation_cache','match_watermark','vulnerix_schema_migrations']) x "
             "where to_regclass('public.'||x) is null;")
    check("required tables exist", objs == "", "", objs)

    check("anon cannot read app_secrets (AI key encryption key)", q("select has_table_privilege('anon','public.app_secrets','SELECT');") == "f")
    check("anon cannot change the CVE catalogue", q("select has_table_privilege('anon','public.nvd_cves','INSERT');") == "f")
    check("anon cannot call get_ai_key_full", q("select has_function_privilege('anon','public.get_ai_key_full(text,text)','EXECUTE');") == "f")
    port = sb.get("KONG_HTTP_PORT", "8000")
    anon = sb.get("ANON_KEY", "")
    code, _ = vx.http_json(f"http://localhost:{port}/rest/v1/app_secrets?select=k", headers={"apikey": anon, "Authorization": f"Bearer {anon}"})
    check("API refuses app_secrets to the public key", code != 200, f"HTTP {code}", f"HTTP {code}")

    deployed = vx.SUPABASE_DIR / "volumes" / "functions"
    for fn in sorted(d.name for d in (vx.APP_DIR / "supabase" / "functions").iterdir() if (d / "index.ts").exists()):
        present = (deployed / fn / "index.ts").exists()
        # agent-api only answers its own routes (it returns 404 for the bare path),
        # so probe a real route; any answer other than 404/5xx means it is running.
        probe = "/api/agent/v1/heartbeat" if fn == "agent-api" else ""
        code, _ = vx.http_json(f"http://localhost:{port}/functions/v1/{fn}{probe}", data={}, headers={"apikey": anon})
        check(f"function {fn} deployed and answering", present and code not in (0, 404, 502, 503), f"HTTP {code}", f"present={present} HTTP {code}")

    r = subprocess.run(["docker", "port", vx.FRONTEND_CONTAINER, "80"], text=True, capture_output=True)
    web_port = (r.stdout.strip().splitlines() or ["0.0.0.0:80"])[0].rsplit(":", 1)[-1]
    code, _ = vx.http_json(f"http://localhost:{web_port}/")
    check("web app answers", code == 200, f"port {web_port}", f"port {web_port} HTTP {code}")

    admins = q("select count(*) from public.user_roles where role='admin';")
    check("an admin user exists", admins not in ("", "0") and not admins.startswith("ERROR"), admins, "run the installer again (it creates the admin account)", warn_only=True)
    check("signup needs the email code", sb.get("ENABLE_EMAIL_AUTOCONFIRM", "").lower() == "false", "", "set ENABLE_EMAIL_AUTOCONFIRM=false (run the installer again)")
    closed = sb.get("DISABLE_SIGNUP", "").lower() == "true"
    check("signup closed while mail is off", closed or vx.mail_configured(sb), "closed" if closed else "open (mail is set up)", "mail is off but signup is open: run configure_mail.py or the installer")
    sec = q("select count(*) from public.vulnerix_schema_migrations where name like '20261211000000_security%';")
    check("security migration applied", sec not in ("", "0") and not sec.startswith("ERROR"), "", "run setup_db.py")

    graph = all(sb.get(k) for k in ("MS_TENANT_ID", "MS_CLIENT_ID", "MS_CLIENT_SECRET"))
    smtp = sb.get("SMTP_HOST") not in ("", "supabase-mail") and not vx.placeholder(sb.get("SMTP_USER", ""))
    check("mail configured", graph or smtp, "Microsoft Graph" if graph else "SMTP", "mail is off: run configure_mail.py", warn_only=True)

    if sb.get("LOGIN_ALERTS", "").strip().lower() != "false":
        check("sign-ins are recorded for the alert mails", q("select count(*) from pg_trigger where tgname='vx_record_login_trg';") == "1", "",
              "the trigger on auth.sessions is missing, so no sign-in alerts are sent: see the output of setup_db.py", warn_only=True)

    if vx.login_email_code(sb):
        check("login codes can be mailed", vx.mail_configured(sb) and sb.get("GOTRUE_HOOK_SEND_EMAIL_ENABLED", "").lower() == "true", "",
              "LOGIN_EMAIL_CODE=true but mail is off, so nobody can log in: run configure_mail.py")
        api = sb.get("API_EXTERNAL_URL", "").rstrip("/")
        api = api[:-len("/auth/v1")] if api.endswith("/auth/v1") else api
        if vx.http_json(f"{api}/auth/v1/settings", headers={"apikey": anon})[0] != 200:
            check("password-only login is blocked at the public address", False, "", f"could not reach {api} from here, so this was not checked: see docs/security.md, 'Login by emailed code'", warn_only=True)
        else:
            open_paths = [p for p in ("token?grant_type=password", "token?grant%5Ftype=password&grant_type=refresh_token", "otp")
                          if vx.http_json(f"{api}/auth/v1/{p}", data={}, headers={"apikey": anon})[0] not in (403, 404)]
            check("password-only login is blocked at the public address", not open_paths, api,
                  f"{api} still accepts {', '.join(open_paths)}, so the login code can be skipped: see docs/security.md, 'Login by emailed code'")

    check("NVD API key set", not vx.placeholder(app.get("NVD_API_KEY", "")), "", "set NVD_API_KEY in .env")
    if vx.IS_WINDOWS:
        r = subprocess.run(["schtasks", "/Query", "/TN", "\\Vulnerix\\Scheduler"], text=True, capture_output=True)
        check("Task Scheduler jobs installed", r.returncode == 0, "\\Vulnerix\\...", "run install.ps1 again")
    else:
        r = subprocess.run(["crontab", "-l"], text=True, capture_output=True)
        check("cron jobs installed", "global_scheduler.sh" in r.stdout, "crontab -l", "run install.sh again (as root)")

    if not args.quick:
        n = q("select count(*) from public.nvd_cves;")
        has = n.isdigit() and int(n) > 0
        check("CVE data downloaded", has, f"{n} CVEs", "first download still running or failed: see logs/initial_load.log", warn_only=True)
        if has:
            m = q("select count(*) from public.match_nvd_cves_v2('microsoft','windows_10', 50, null);")
            check("matching works (sample product microsoft/windows_10)", m.isdigit() and int(m) > 0, f"{m} candidates", m, warn_only=True)

    fails = results.count("FAIL")
    print(f"\n  {results.count('PASS')} passed, {results.count('WARN')} warnings, {fails} failed")
    sys.exit(1 if fails else 0)


if __name__ == "__main__":
    main()
