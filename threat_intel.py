#!/usr/bin/env python3
"""
threat_intel.py - downloads the data behind the "Fix these first" list into public.cve_threat_intel:

  KEV   CISA's Known Exploited Vulnerabilities catalog: CVEs used in real attacks (CC0).
  EPSS  FIRST's Exploit Prediction Scoring System: the chance that a CVE is exploited in the next 30 days.

Started every 5 minutes by global_scheduler.sh / global_scheduler.ps1 (so existing installs get it without
re-running the installer). It exits at once unless a source is due: about once a day, or hourly after a
failed download. A file that is truncated or in an unknown format is refused and the old data stays.

Only the public files are downloaded; nothing about this install is sent.
Turn it off with THREAT_INTEL="off" in .env.

Usage:
  python3 threat_intel.py           update the sources that are due
  python3 threat_intel.py --force   update both now
"""
import argparse
import csv
import gzip
import io
import json
import os
import re
import sys
import time
import zlib
from datetime import date, datetime, timedelta, timezone
from pathlib import Path

HERE = Path(__file__).resolve().parent

REFRESH_AFTER = timedelta(hours=20)
RETRY_AFTER = timedelta(hours=1)
TIMEOUT = 60
# Both feeds only grow (about 1,900 and 300,000+ rows in December 2026), so fewer rows means a bad file.
KEV_MIN_ROWS = 1000
EPSS_MIN_ROWS = 200_000
CVE_ID = re.compile(r"^CVE-\d{4}-\d{4,}$")

KEV_URLS = [
    "https://www.cisa.gov/sites/default/files/feeds/known_exploited_vulnerabilities.json",
    "https://raw.githubusercontent.com/cisagov/kev-data/main/known_exploited_vulnerabilities.json",
]


def epss_urls(today):
    """The current file, then the publisher's GitHub archive (dated files; today's may not be out yet)."""
    archive = "https://raw.githubusercontent.com/empiricalsec/epss_scores/main/{0:%Y}/epss_scores-{0:%Y-%m-%d}.csv.gz"
    return ["https://epss.empiricalsecurity.com/epss_scores-current.csv.gz",
            archive.format(today), archive.format(today - timedelta(days=1))]


class FeedError(Exception):
    pass


def log(*a):
    print(time.strftime("%Y-%m-%d %H:%M:%S"), f"{Path(sys.argv[0]).stem}:", *a, flush=True)


# ---------------------------------------------------------------- parsing
def _day(value):
    try:
        return date.fromisoformat((value or "")[:10])
    except ValueError:
        return None


def parse_kev(body):
    """-> (release date, [(cve_id, date_added, due_date, ransomware)])"""
    try:
        feed = json.loads(body)
        items = feed["vulnerabilities"]
        rows = {}
        for v in items:
            cve = str(v.get("cveID", "")).strip().upper()
            if CVE_ID.match(cve):
                rows[cve] = (cve, _day(v.get("dateAdded")), _day(v.get("dueDate")),
                             str(v.get("knownRansomwareCampaignUse", "")).lower() == "known")
    except (ValueError, KeyError, TypeError, AttributeError) as e:
        raise FeedError(f"not a KEV catalog: {e!r}") from e
    if len(rows) < KEV_MIN_ROWS:
        raise FeedError(f"KEV catalog has only {len(rows)} CVEs; refused")
    return _day(feed.get("dateReleased")), list(rows.values())


def parse_epss(body):
    """-> (score date, [(cve_id, epss, percentile)])"""
    try:
        text = gzip.decompress(body).decode("utf-8")
    except (OSError, EOFError, zlib.error, UnicodeDecodeError) as e:
        raise FeedError(f"not an EPSS file: {e!r}") from e
    head, _, rest = text.partition("\n")
    scored = re.search(r"score_date:(\d{4}-\d{2}-\d{2})", head)
    reader = csv.reader(io.StringIO(rest))
    if not scored or next(reader, None) != ["cve", "epss", "percentile"]:
        raise FeedError("EPSS file format changed; refused")
    rows = {}
    for r in reader:
        try:
            cve, score, pct = r[0].strip().upper(), float(r[1]), float(r[2])
        except (IndexError, ValueError):
            continue
        if CVE_ID.match(cve) and 0 <= score <= 1 and 0 <= pct <= 1:
            rows[cve] = (cve, score, pct)
    if len(rows) < EPSS_MIN_ROWS:
        raise FeedError(f"EPSS file has only {len(rows)} CVEs; refused")
    return _day(scored.group(1)), list(rows.values())


# ---------------------------------------------------------------- scheduling and download
def is_due(updated_at, attempted_at, now):
    if attempted_at and now - attempted_at < RETRY_AFTER:
        return False
    return updated_at is None or now - updated_at >= REFRESH_AFTER


def http_get(url):
    import requests
    r = requests.get(url, timeout=TIMEOUT, headers={"User-Agent": "Vulnerix"})
    r.raise_for_status()
    return r.content


def first_good(urls, parse, get=http_get):
    """Parsed body of the first address that returns a usable file."""
    problems = []
    for url in urls:
        try:
            return parse(get(url))
        except (OSError, FeedError) as e:  # requests' exceptions are OSErrors
            problems.append(f"{url}: {e}")
    raise FeedError("; ".join(problems))


# ---------------------------------------------------------------- database
def _copy(cur, table, columns, rows):
    buf = io.StringIO()
    csv.writer(buf).writerows(rows)  # None is written as an empty field, which COPY CSV reads as NULL
    buf.seek(0)
    cur.copy_expert(f"COPY {table} ({columns}) FROM STDIN WITH (FORMAT csv)", buf)


def store_kev(cur, rows):
    cur.execute("CREATE TEMP TABLE kev_in (cve_id text PRIMARY KEY, added date, due date, ransomware boolean) ON COMMIT DROP")
    _copy(cur, "kev_in", "cve_id, added, due, ransomware", rows)
    cur.execute("""
        INSERT INTO public.cve_threat_intel AS t (cve_id, kev, kev_date_added, kev_due_date, kev_ransomware)
        SELECT cve_id, true, added, due, ransomware FROM kev_in
        ON CONFLICT (cve_id) DO UPDATE SET kev = true, kev_date_added = excluded.kev_date_added,
               kev_due_date = excluded.kev_due_date, kev_ransomware = excluded.kev_ransomware
         WHERE (t.kev, t.kev_date_added, t.kev_due_date, t.kev_ransomware) IS DISTINCT FROM
               (true, excluded.kev_date_added, excluded.kev_due_date, excluded.kev_ransomware)""")
    # CISA occasionally removes a CVE from the catalog.
    cur.execute("""
        UPDATE public.cve_threat_intel t
           SET kev = false, kev_date_added = NULL, kev_due_date = NULL, kev_ransomware = false
         WHERE t.kev AND NOT EXISTS (SELECT 1 FROM kev_in k WHERE k.cve_id = t.cve_id)""")


def store_epss(cur, rows):
    cur.execute("CREATE TEMP TABLE epss_in (cve_id text PRIMARY KEY, epss numeric(6,5), pct numeric(6,5)) ON COMMIT DROP")
    _copy(cur, "epss_in", "cve_id, epss, pct", rows)
    cur.execute("""
        INSERT INTO public.cve_threat_intel AS t (cve_id, epss, epss_percentile)
        SELECT cve_id, epss, pct FROM epss_in
        ON CONFLICT (cve_id) DO UPDATE SET epss = excluded.epss, epss_percentile = excluded.epss_percentile
         WHERE (t.epss, t.epss_percentile) IS DISTINCT FROM (excluded.epss, excluded.epss_percentile)""")


def update_source(conn, name, urls, parse, store, now, force=False):
    """Update one source if it is due. Returns False only when a download or save failed."""
    import psycopg2
    with conn, conn.cursor() as cur:
        # The row lock keeps two runs from downloading the same source at once.
        cur.execute("SELECT updated_at, attempted_at FROM public.threat_intel_sources WHERE source = %s FOR UPDATE", (name,))
        updated_at, attempted_at = cur.fetchone()
        if not force and not is_due(updated_at, attempted_at, now):
            return True
        cur.execute("UPDATE public.threat_intel_sources SET attempted_at = %s WHERE source = %s", (now, name))
    try:
        data_date, rows = first_good(urls, parse)
        with conn, conn.cursor() as cur:
            count = store(cur, rows) or len(rows)
            cur.execute("UPDATE public.threat_intel_sources SET updated_at = now(), data_date = %s, row_count = %s, last_error = NULL "
                        "WHERE source = %s", (data_date, count, name))
    except (FeedError, psycopg2.Error) as e:
        with conn, conn.cursor() as cur:
            cur.execute("UPDATE public.threat_intel_sources SET last_error = %s WHERE source = %s", (str(e)[:500], name))
        log(f"{name} update failed, keeping the old data:", e)
        return False
    log(f"{name} updated: {count} rows, data of {data_date}")
    return True


def connect(switch):
    """Database connection, or None when the .env setting `switch` is off."""
    import psycopg2
    from dotenv import load_dotenv
    load_dotenv(dotenv_path=HERE / ".env")
    if os.getenv(switch, "").strip().lower() in ("off", "false", "0", "no"):
        return None
    return psycopg2.connect(host=os.getenv("POSTGRES_HOST", "localhost"), port=int(os.getenv("POSTGRES_PORT", "5433")),
                            dbname=os.getenv("POSTGRES_DB", "postgres"), user=os.getenv("POSTGRES_USER", "postgres"),
                            password=os.getenv("POSTGRES_PASSWORD", ""), connect_timeout=10)


def main():
    ap = argparse.ArgumentParser(description="Update known-exploited (KEV) and exploit-chance (EPSS) data")
    ap.add_argument("--force", action="store_true", help="update both sources now")
    args = ap.parse_args()

    conn = connect("THREAT_INTEL")
    if conn is None:
        return 0
    try:
        with conn, conn.cursor() as cur:
            cur.execute("SELECT to_regclass('public.threat_intel_sources') IS NOT NULL")
            if not cur.fetchone()[0]:
                log("database not upgraded yet (run setup_db.py); skipping")
                return 0
        now = datetime.now(timezone.utc)
        ok = update_source(conn, "kev", KEV_URLS, parse_kev, store_kev, now, args.force)
        ok = update_source(conn, "epss", epss_urls(now.date()), parse_epss, store_epss, now, args.force) and ok
        return 0 if ok else 1
    finally:
        conn.close()


if __name__ == "__main__":
    sys.exit(main())
