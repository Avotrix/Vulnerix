#!/usr/bin/env python3
"""First data load after install (started in the background by install.py).
1. NVD CVEs from NVD_START_YEAR (nvd_fetcher.py)       about 10-40 min
2. CERT-IN advisories of the current year              about 10-20 min
3. full CVE match for every user that has a tech stack
Progress goes to logs/initial_load.log; logs/initial_load.status holds the last state."""
import datetime
import subprocess
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import vxlib as vx  # noqa: E402

STATUS = vx.LOG_DIR / "initial_load.status"


def mark(text):
    line = f"{datetime.datetime.now():%Y-%m-%d %H:%M:%S} {text}"
    print(line, flush=True)
    STATUS.write_text(line + "\n", encoding="utf-8")


def run_step(name, cmd):
    mark(f"RUNNING {name}")
    r = subprocess.run(cmd, cwd=vx.APP_DIR)
    if r.returncode != 0:
        mark(f"FAILED {name} (exit {r.returncode}) - see the lines above; the daily job retries tomorrow")
        return False
    mark(f"DONE {name}")
    return True


def main():
    vx.LOG_DIR.mkdir(exist_ok=True)
    py = str(vx.venv_python())
    run_step("NVD download", [py, "nvd_fetcher.py"])
    run_step("CERT-IN download", [py, "cert_in_past_data_extract.py", "--start-year", str(datetime.date.today().year)])
    sb = vx.read_env(vx.SB_ENV)
    srk = sb.get("SERVICE_ROLE_KEY", "")
    port = sb.get("KONG_HTTP_PORT", "8000")
    try:
        emails = [e for e in vx.psql("select distinct email_id from public.tech_stack;").split() if "@" in e]
    except Exception as e:
        emails = []
        mark(f"could not read tech stack users: {e}")
    for em in emails:
        code, body = vx.http_json(f"http://localhost:{port}/functions/v1/cve-engine",
                                  {"trigger": "scheduled", "targetEmail": em, "mode": "full"},
                                  headers={"Authorization": f"Bearer {srk}"}, timeout=170)
        print(f"  full match {em}: HTTP {code} {body[:200]}", flush=True)
    mark(f"FINISHED first load ({len(emails)} user(s) matched)")


if __name__ == "__main__":
    main()
