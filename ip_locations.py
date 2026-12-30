#!/usr/bin/env python3
"""Loads the free DB-IP City Lite file into the database, so sign-in alert mails can show an approximate place.

The lookup happens in the database: no visitor's IP address is ever sent to an outside service. The only
outside call is the download of the public file (about 100 MB) from download.db-ip.com, once a month.
The scheduler starts this every 5 minutes; it exits at once when the month's file is loaded or was tried
in the last 24 hours. Turn it off with IP_LOCATION_DOWNLOAD="false" in .env (mails then say "Not available").
Data: IP Geolocation by DB-IP (https://db-ip.com), CC BY 4.0.

  python ip_locations.py                 normal run
  python ip_locations.py --file X.csv.gz load a file you downloaded yourself
"""
import csv
import datetime
import gzip
import io
import os
import socket
import struct
import sys
import tempfile
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parent
STAMP = ROOT / "logs" / ".ip_locations_at"
URL = "https://download.db-ip.com/free/dbip-city-lite-{}.csv.gz"
BLOCK = 1024                # ranges per database row; ip_location() in the migration reads this layout
MIN_RANGES = 1_000_000      # a complete file has several million


def pack(rows):
    """CSV rows (first IP, last IP, continent, country, region, city, ...) -> (names, blocks).
    names: {(country, region, city): id}; blocks: [(family, first_ip, entries)]."""
    names, blocks = {}, []
    family, last_key, last_id, buf, first, count = 0, b"", None, bytearray(), b"", 0
    total = 0

    def flush():
        nonlocal buf, count
        if count:
            blocks.append((family, first, bytes(buf)))
        buf, count = bytearray(), 0

    for r in rows:
        ip = r[0]
        fam = 6 if ":" in ip else 4
        key = socket.inet_pton(socket.AF_INET6, ip)[:8] if fam == 6 else socket.inet_pton(socket.AF_INET, ip)
        if fam != family:
            flush()
            if fam < family:
                raise ValueError("the file is not sorted (IPv4 after IPv6)")
            family, last_key, last_id = fam, b"", None
        if key < last_key:
            raise ValueError(f"the file is not sorted at {ip}")
        total += 1
        loc = names.setdefault((r[3], r[4], r[5]), len(names) + 1)
        if loc == last_id or key == last_key:      # same place as before, or an IPv6 range smaller than /64
            continue
        if count == BLOCK:
            flush()
        if not count:
            first = key
        buf += key + struct.pack(">I", loc)
        count += 1
        last_key, last_id = key, loc
    flush()
    return names, blocks, total


def clean(s):
    return s.replace("\\", " ").replace("\t", " ").replace("\n", " ").replace("\r", " ").replace("\0", "")


def store(conn, names, blocks, version):
    with conn, conn.cursor() as cur:
        cur.execute("TRUNCATE public.ip_location_names, public.ip_location_blocks")
        cur.copy_expert("COPY public.ip_location_names (id, country, region, city) FROM STDIN",
                        io.StringIO("".join(f"{i}\t{clean(c)}\t{clean(r)}\t{clean(t)}\n" for (c, r, t), i in names.items())))
        cur.copy_expert("COPY public.ip_location_blocks (family, first_ip, entries) FROM STDIN",
                        io.StringIO("".join(f"{f}\t\\\\x{k.hex()}\t\\\\x{b.hex()}\n" for f, k, b in blocks)))
        cur.execute("INSERT INTO public.vulnerix_config (k, v) VALUES ('ip_locations', %s) "
                    "ON CONFLICT (k) DO UPDATE SET v = EXCLUDED.v, updated_at = now()", (version,))


def load(conn, path, version):
    with gzip.open(path, "rt", encoding="utf-8", newline="") as fh:
        names, blocks, total = pack(csv.reader(fh))
    if total < MIN_RANGES:
        raise ValueError(f"the file has only {total} ranges, so it is not complete")
    store(conn, names, blocks, version)
    print(f"[ip_locations] {version}: {total} ranges, {len(names)} places loaded")


def months(today):
    """This month's file, else last month's (a new file can appear a few days late)."""
    return [today.strftime("%Y-%m"), (today.replace(day=1) - datetime.timedelta(days=1)).strftime("%Y-%m")]


def main():
    own = sys.argv[2] if len(sys.argv) == 3 and sys.argv[1] == "--file" else None
    if not own and STAMP.exists() and time.time() - STAMP.stat().st_mtime < 86400:
        return 0
    from dotenv import load_dotenv
    load_dotenv(ROOT / ".env")
    if not own and os.getenv("IP_LOCATION_DOWNLOAD", "").strip().lower() in ("false", "0", "no", "off"):
        return 0
    STAMP.parent.mkdir(exist_ok=True)
    STAMP.touch()       # before the work: a second scheduler run must not start the same download
    from setup_db import connect
    conn = connect()
    if own:
        load(conn, own, "own file")
        return 0
    import requests
    with conn, conn.cursor() as cur:
        cur.execute("SELECT v FROM public.vulnerix_config WHERE k = 'ip_locations'")
        have = (cur.fetchone() or [""])[0]
    for month in months(datetime.date.today()):
        if month == have:
            return 0
        with requests.get(URL.format(month), stream=True, timeout=60) as r:
            if r.status_code == 404:
                continue
            r.raise_for_status()
            fd, tmp = tempfile.mkstemp(suffix=".csv.gz")
            try:
                with os.fdopen(fd, "wb") as fh:
                    for chunk in r.iter_content(1 << 20):
                        fh.write(chunk)
                load(conn, tmp, month)
            finally:
                os.unlink(tmp)
        return 0
    print("[ip_locations] no file found for this month or last month")
    return 1


if __name__ == "__main__":
    sys.exit(main())
