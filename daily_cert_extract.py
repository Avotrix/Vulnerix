"""
CERT-IN Daily Incremental Extractor
Checks for new CERT-IN advisories since the last run and upserts them to cert_in_cves.
Run this daily via cron or task scheduler.
Usage: python daily_cert_extract.py
"""

# Overlap guard (added for multi-frequency fetch)
import os as _os, sys as _sys, atexit as _atexit
_LOCK_PATH = "/tmp/cert_daily_fetch.lock"
try:
    import fcntl as _fcntl
    _lock_fp = open(_LOCK_PATH, "w")
    try:
        _fcntl.flock(_lock_fp, _fcntl.LOCK_EX | _fcntl.LOCK_NB)
    except BlockingIOError:
        print("[CERT-IN Daily] another run is still in progress ??? exiting to avoid overlap.")
        _sys.exit(0)
    _lock_fp.write(str(_os.getpid()))
    _lock_fp.flush()
    @_atexit.register
    def _release_lock():
        try:
            _fcntl.flock(_lock_fp, _fcntl.LOCK_UN); _lock_fp.close()
        except Exception:
            pass
except ImportError:
    pass  # fcntl not available (non-unix) ??? skip guard
# ------------------------------------------------------------


import sys
import os
import re
import json
import time
import random
import requests
from requests.adapters import HTTPAdapter
from urllib3.util.retry import Retry
from bs4 import BeautifulSoup
import download_status
from cert_in_db import get_connection, upsert_items, get_existing_civns, get_max_civn_number

BASE_URL = "https://www.cert-in.org.in/s2cMainServlet"
HEADERS  = {"User-Agent": "Mozilla/5.0", "Accept": "*/*"}
YEAR     = str(__import__("datetime").date.today().year)  # current year
PREVIOUS_YEAR_UNTIL_MONTH = 2  # January and February: last year's numbers are checked too
LOOKAHEAD = 50             # how many sequential CIVNs to check ahead

# ── HTTP helpers ──────────────────────────────────────────────────────────────

def create_session():
    s = requests.Session()
    retry = Retry(total=3, backoff_factor=1, status_forcelist=[429, 500, 502, 503, 504])
    adapter = HTTPAdapter(max_retries=retry)
    s.mount("http://", adapter)
    s.mount("https://", adapter)
    return s

def fetch_page(url, params=None):
    session = create_session()
    try:
        r = session.get(url, params=params, headers=HEADERS, timeout=30)
        r.raise_for_status()
        return r.text
    finally:
        session.close()

# ── Parsers ───────────────────────────────────────────────────────────────────

def clean_text(val):
    val = (val or "").strip()
    return re.sub(r"^[:\s]+", "", val).strip()

def clean_multiline_section(text):
    return [line.strip() for line in text.splitlines() if line.strip()]

def extract_section_text(flat, section, next_sections):
    start = flat.find(section)
    if start == -1:
        return ""
    ends = [flat.find(n, start + len(section)) for n in next_sections]
    ends = [i for i in ends if i != -1]
    end = min(ends) if ends else len(flat)
    return flat[start + len(section):end].strip()

def extract_title(soup, flat):
    for src in [soup.get_text(" ", strip=True), flat]:
        m = re.search(r"CIVN-\d{4}-\d{4,}\s*(?:[-–]\s*)?(.*)", src)
        if m:
            cleaned = re.sub(r"\s+", " ", m.group(1).strip())
            cleaned = re.split(r"Original Issue Date|Severity Rating|Software Affected", cleaned)[0].strip()
            if cleaned:
                return cleaned
    return "Vulnerability"

def parse_vulnerability(url: str) -> dict:
    session = create_session()
    try:
        r = session.get(url, headers=HEADERS, timeout=30)
        r.raise_for_status()
        html = r.text
    finally:
        session.close()

    soup = BeautifulSoup(html, "html.parser")
    flat = soup.get_text("\n", strip=True)
    flat = re.split(r"Disclaimer|Contact Information|Postal address", flat)[0]

    sections = {
        "Software Affected": extract_section_text(flat, "Software Affected", ["Overview", "Target Audience", "Risk Assessment"]),
        "Overview":          extract_section_text(flat, "Overview",          ["Target Audience", "Risk Assessment", "Impact Assessment", "Description"]),
        "Target Audience":   extract_section_text(flat, "Target Audience",   ["Risk Assessment", "Impact Assessment", "Description"]),
        "Risk Assessment":   extract_section_text(flat, "Risk Assessment",   ["Impact Assessment", "Description", "Solution"]),
        "Impact Assessment": extract_section_text(flat, "Impact Assessment", ["Description", "Solution"]),
        "Description":       extract_section_text(flat, "Description",       ["Solution", "Vendor Information", "References"]),
        "Solution":          extract_section_text(flat, "Solution",          ["Vendor Information", "References"]),
        "Vendor Information":extract_section_text(flat, "Vendor Information",["References", "CVE Name"]),
        "References":        extract_section_text(flat, "References",        ["CVE Name"]),
    }

    civn_m  = re.search(r"CIVN-\d{4}-\d{4,}", url)
    issue_m = re.search(r"Original Issue Date:\s*([A-Za-z]+\s+\d{1,2},?\s+\d{4})", flat)
    sev_m   = re.search(r"Severity Rating:\s*([A-Z]+)", flat)

    return {
        "civn_name":          civn_m.group(0) if civn_m else "",
        "url":                url,
        "title":              extract_title(soup, flat),
        "issue_date":         issue_m.group(1).strip() if issue_m else "",
        "severity":           sev_m.group(1).strip() if sev_m else "",
        "software_affected":  clean_multiline_section(sections["Software Affected"]),
        "cve_list":           sorted(set(re.findall(r"CVE-\d{4}-\d{4,7}", flat))),
        "description":        clean_text(sections["Description"]),
        "overview":           clean_text(sections["Overview"]),
        "target_audience":    clean_text(sections["Target Audience"]),
        "risk_assessment":    clean_text(sections["Risk Assessment"]),
        "impact_assessment":  clean_text(sections["Impact Assessment"]),
        "solution":           clean_text(sections["Solution"]),
        "vendor_information": clean_text(sections["Vendor Information"]),
        "references_text":    clean_text(sections["References"]),
        "raw_text_preview":   flat[:1500],
    }

# ── Which numbers to check ────────────────────────────────────────────────────

def years_to_check(today):
    """Years whose CIVN numbers are checked. CERT-In can still publish last year's numbers after New Year."""
    if today.month <= PREVIOUS_YEAR_UNTIL_MONTH:
        return [today.year - 1, today.year]
    return [today.year]

def fetch_advisory(civn):
    """One advisory, or None when CERT-In has no such number. Raises when CERT-In can't be read."""
    url = f"{BASE_URL}?pageid=PUBVLNOTES01&VLCODE={civn}"
    print(f"  Checking {civn}...", end="", flush=True)
    try:
        if civn not in fetch_page(url):
            print(" not found.")
            return None
        print(" found! Parsing...")
        item = parse_vulnerability(url)
    except Exception as e:
        print(f" ERROR: {e}")
        raise
    time.sleep(random.uniform(1, 2))
    return item

def find_new(year, last_num, lookahead):
    """(advisories of one year after last_num, problem or None). Stops at the first number that does not exist
    yet. Also stops at one that can't be read: storing a later one would make the next run skip it for good."""
    items = []
    for num in range(last_num + 1, last_num + lookahead + 1):
        civn = f"CIVN-{year}-{str(num).zfill(4)}"
        try:
            item = fetch_advisory(civn)
        except Exception as e:
            return items, f"{civn} could not be read from CERT-In ({download_status.reason(e)})."
        if item is None:
            break
        items.append(item)
    return items, None

# ── Completeness check ────────────────────────────────────────────────────────

def listed_civns(year):
    """Numbers on the first page of CERT-In's own list of the year: the newest 20 or so."""
    html = fetch_page(BASE_URL, {"pageid": "VLNLIST02", "year": str(year)})
    return sorted(set(re.findall(rf"CIVN-{year}-\d{{4,}}", html)))

def find_missed(year, known, last_num, today):
    """(advisories, problems): what CERT-In's list of the year has and `known` has not. This finds advisories that
    counting up did not reach, for example after a number that CERT-In never published."""
    try:
        listed = listed_civns(year)
    except Exception as e:
        return [], [f"CERT-In's list of {year} advisories could not be read ({download_status.reason(e)})."]
    if not listed:
        if year == today.year and today.month == 1 and not any(c.startswith(f"CIVN-{year}-") for c in known):
            return [], []  # the new year has no advisories yet
        return [], [f"CERT-In's list of {year} advisories is empty or has changed, so new ones may be missed."]
    # The list page only has the newest numbers, so the ones between our last and the listed ones are tried too.
    numbers = {int(c.split("-")[2]) for c in listed}
    numbers |= set(range(last_num + 1, max(numbers)))
    items, unread = [], []
    for num in sorted(numbers):
        civn = f"CIVN-{year}-{str(num).zfill(4)}"
        if civn in known:
            continue
        try:
            item = fetch_advisory(civn)
        except Exception as e:
            return items, [f"{civn} could not be read from CERT-In ({download_status.reason(e)})."]  # as in find_new
        if item is not None:
            items.append(item)
        elif civn in listed:
            unread.append(civn)
    return items, [f"CERT-In lists {', '.join(unread)}, but the advisory page could not be read."] if unread else []

# ── Main ──────────────────────────────────────────────────────────────────────

def main():
    global LOOKAHEAD
    import argparse
    ap = argparse.ArgumentParser(description="CERT-IN daily extractor: fetches CIVN advisories newer than the last one in the DB.")
    ap.add_argument("--dry-run", action="store_true", help="check the DB connection and show the last CIVN, fetch nothing")
    ap.add_argument("--lookahead", type=int, default=None, help="how many next CIVN numbers to try (default %s)" % LOOKAHEAD)
    args = ap.parse_args()
    if args.lookahead:
        LOOKAHEAD = args.lookahead
    conn = get_connection()

    new_items, problems = [], []
    today = __import__("datetime").date.today()
    known = set() if args.dry_run else get_existing_civns(conn)
    for year in years_to_check(today):
        # Find the highest CIVN number already in DB for this year
        last_num = get_max_civn_number(conn, str(year))
        print(f"[CERT-IN Daily] Last CIVN in DB: CIVN-{year}-{str(last_num).zfill(4) if last_num else 'none'}")
        if args.dry_run:
            continue
        if not last_num and str(year) != YEAR:
            continue  # no advisories of last year here: cert_in_past_data_extract.py loads those
        print(f"[CERT-IN Daily] Checking next {LOOKAHEAD} CIVNs from {last_num + 1}...")
        items, problem = find_new(year, last_num, LOOKAHEAD)
        new_items += items
        if problem:
            problems.append(problem)
            continue  # CERT-In can't be read right now; the next run starts at the same number
        missed, more = find_missed(year, known | {i["civn_name"] for i in items}, last_num, today)
        new_items += missed
        problems += more
    if args.dry_run:
        print("[CERT-IN Daily] Dry run - DB connection OK, nothing fetched.")
        conn.close()
        return None

    inserted = upsert_items(conn, new_items) if new_items else 0
    if not problems:  # problems are logged by download_status
        try:
            _now = __import__("datetime").datetime.now().strftime("%d %b %Y %H:%M")
            _nv = f"{inserted} new CIVN ingested, latest CIVN-{YEAR}, on {_now}" if inserted else f"No new advisories on {_now}"
            with conn.cursor() as _c:
                _c.execute("SELECT new_value FROM admin_audit_logs WHERE source=%s AND new_value IS NOT NULL ORDER BY created_at DESC LIMIT 1", ("cert_daily",))
                _row=_c.fetchone(); _prev=_row[0] if _row else "-"
                _c.execute("INSERT INTO admin_audit_logs (source, status, summary, previous_value, new_value, action_performed, page_affected, created_at) VALUES (%s,%s,%s,%s,%s,%s,%s, now())", ("cert_daily","OK",_nv,_prev,_nv,"cert_daily","system"))
            conn.commit()
        except Exception as _e:
            print(f"[CERT-IN Daily] log write failed: {_e}")
    conn.close()
    print(f"[CERT-IN Daily] Done. {inserted} new advisories upserted into cert_in_cves." if inserted else "[CERT-IN Daily] No new advisories found.")
    return problems

if __name__ == "__main__":
    sys.exit(download_status.run("cert_in", main))
