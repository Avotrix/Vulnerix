"""
download_status.py - records how each NVD and CERT-In download ended, in public.download_status.

Used by daily_nvd_extract.py and daily_cert_extract.py. Admins see a problem in the web app and get a mail
(SQL functions download_health and claim_download_alerts). A run that never starts, or that cannot reach the
database, leaves no record; the SQL then reports the download as overdue.
"""
import os
import sys
import traceback

MAX_TEXT = 500

RECORD_SQL = """
UPDATE public.download_status SET
    finished_at   = now(),
    ok_at         = CASE WHEN %(problem)s::text IS NULL THEN now() ELSE ok_at END,
    problem_since = CASE WHEN %(problem)s::text IS NULL THEN NULL ELSE coalesce(problem_since, now()) END,
    alerted_at    = CASE WHEN %(problem)s::text IS NULL THEN NULL ELSE alerted_at END,
    problem       = %(problem)s
 WHERE source = %(source)s
"""


def reason(e):
    """A failed web request in words an admin can read; the log has the full error."""
    import requests
    response = getattr(e, "response", None)
    if response is not None:
        return f"HTTP {response.status_code}"
    if isinstance(e, requests.exceptions.Timeout):
        return "no answer in time"
    if isinstance(e, requests.exceptions.ConnectionError):
        return "no connection"
    return str(e)[:150] or type(e).__name__


def connect():
    import psycopg2
    return psycopg2.connect(host=os.getenv("POSTGRES_HOST", "localhost"), port=int(os.getenv("POSTGRES_PORT", "5433")),
                            dbname=os.getenv("POSTGRES_DB", "postgres"), user=os.getenv("POSTGRES_USER", "postgres"),
                            password=os.getenv("POSTGRES_PASSWORD", ""), connect_timeout=10)


def refresh_os_updates(conn, tag):
    """Learns the latest Windows and macOS builds from the CVE data just stored (SQL refresh_os_updates)."""
    try:
        with conn.cursor() as cur:
            cur.execute("SELECT public.refresh_os_updates();")
            n = cur.fetchone()[0]
        conn.commit()
        print(f"[{tag}] Windows and macOS updates refreshed: {n} known updates.")
    except Exception as e:
        conn.rollback()
        print(f"[{tag}] Windows and macOS updates refresh skipped: {e}")


def record(source, problem):
    """problem: text for the admins, or None when the download is complete. Never raises."""
    try:
        conn = connect()  # not the job's connection: that one can be in a failed transaction
        try:
            with conn, conn.cursor() as cur:
                cur.execute(RECORD_SQL, {"source": source, "problem": problem[:MAX_TEXT] if problem else None})
                if problem:
                    cur.execute("SELECT public.log_system_event(%s, 'ERROR', NULL, 'download failed or incomplete', %s)",
                                ("nvd_daily" if source == "nvd" else "cert_daily", problem[:2000]))
        finally:
            conn.close()
    except Exception as e:
        print(f"[WARN] could not save the download status: {e}")


def run(source, job):
    """Run a download job and record how it ended. Returns the exit code.

    The job returns a list of problems (empty = complete), or None when it downloaded nothing (--dry-run)."""
    try:
        problems = job()
        if problems is None:
            return 0
        problem = " ".join(problems) or None
    except SystemExit as e:
        if e.code in (None, 0, 2):  # --help, or a wrong option on the command line
            raise
        problem = e.code if isinstance(e.code, str) else "The download stopped with an error."
        print(problem)
    except Exception as e:
        traceback.print_exc(file=sys.stdout)
        problem = str(e) or type(e).__name__
    record(source, problem)
    if problem:
        print(f"[ERROR] Download incomplete: {problem}")
    return 1 if problem else 0
