#!/usr/bin/env python3
"""
support_dates.py - downloads end-of-support dates (https://endoflife.date, MIT license) into public.support_*:
which release lines of about 490 products still get security updates, and until when. Products missing there
come from support_extra.json, a short list read from the makers' own pages.

Started every 5 minutes by global_scheduler.sh / global_scheduler.ps1. It exits at once unless an update is
due: about once a day, or hourly after a failed download. A file that is truncated or in an unknown format is
refused and the old data stays.

Only the public file is downloaded; nothing about this install is sent.
Turn it off with SUPPORT_DATES="off" in .env.

Usage:
  python3 support_dates.py           update if due
  python3 support_dates.py --force   update now
"""
import argparse
import json
import re
import sys
from datetime import date, datetime, timedelta, timezone

from threat_intel import HERE, FeedError, _copy, _day, connect, log, update_source

URLS = ["https://endoflife.date/api/v1/products/full"]
# The file has about 490 products and 9,600 release lines (January 2027) and only grows.
MIN_PRODUCTS = 300
MIN_CYCLES = 5000

# Makers add and change dates: a "supported, no end announced" in support_extra.json counts this long after its check.
EXTRA_VALID = timedelta(days=180)

# CPE and everyday names that the data itself does not list: (vendor, product) -> endoflife.date product.
EXTRA_NAMES = {
    ("cisco", "ios_xe"): "cisco-ios-xe",
    ("citrix", "virtual_apps_and_desktops"): "citrix-vad",
    ("f5", "big-ip"): "big-ip",
    ("isc", "bind"): "bind-9",
    ("isc", "dhcp"): "isc-dhcp",
    ("docker", "docker"): "docker-engine",
    ("microsoft", "powershell"): "powershell",
    ("microsoft", "sharepoint_server"): "sharepoint",
    ("microsoft", "windows_server"): "windows-server",
    ("mysql", "mysql"): "mysql",
    ("nginx", "nginx"): "nginx",
    ("notepad-plus-plus", "notepad++"): "notepad-plus-plus",
    ("oracle", "database"): "oracle-database",
    ("oracle", "database_server"): "oracle-database",
    ("oracle", "mysql_server"): "mysql",
    ("palo_alto_networks", "pan-os"): "pan-os",
    ("paloaltonetworks", "pan-os"): "pan-os",
    ("veeam", "backup_&_replication"): "veeam-backup-and-replication",
    ("veeam", "backup_and_replication"): "veeam-backup-and-replication",
    ("veeam", "veeam_backup_&_replication"): "veeam-backup-and-replication",
}


def name_key(vendor, product):
    """Same as the SQL function support_name_key."""
    def norm(s):
        return re.sub(r"[\s_-]+", "_", s.strip().lower())
    return f"{norm(vendor)}|{norm(product)}"


def cpe_name(identifier):
    """'cpe:2.3:a:f5:nginx' or 'cpe:/a:f5:nginx' -> ('f5', 'nginx')"""
    m = re.match(r"^cpe:(?:2\.3:|/)[aoh]:([^:]+):([^:]+)", identifier)
    return tuple(part.replace("\\", "") for part in m.groups()) if m else None


def full_names(*names):
    """Keys for 'vendor and product in one': "Microsoft SharePoint" -> '|microsoft_sharepoint'"""
    return {name_key("", n) for n in names if n}


def add_extra(products, names, cycles, today):
    """Products of support_extra.json that endoflife.date does not have."""
    known = {key for key, _ in names}
    for p in json.loads((HERE / "support_extra.json").read_text(encoding="utf-8"))["products"]:
        slug = p["name"]
        keys = {name_key(*n.split(":")) for n in p["names"]}
        if slug in products or keys & known:
            continue
        products[slug] = (slug, p["label"], p["link"])
        names |= {(key, slug) for key in keys | full_names(p["label"])}
        for cycle, ends in p["releases"]:
            if ends is False and today > date.fromisoformat(p["checked"]) + EXTRA_VALID:
                continue
            day = None if isinstance(ends, bool) else date.fromisoformat(ends)
            cycles[slug, cycle] = (slug, cycle, cycle, None, ends is True or (day is not None and day < today), day, None)


def parse(body, today=None):
    """-> (date of the data, {"products", "names", "cycles"})"""
    products, names, cycles = {}, set(), {}
    try:
        feed = json.loads(body)
        for p in feed["result"]:
            slug = p["name"]
            link = p["links"]["html"]
            products[slug] = (slug, p["label"], link if link.startswith("https://") else None)
            names |= {(key, slug) for key in full_names(slug, p["label"], *(p.get("aliases") or []))}
            for i in p["identifiers"]:
                name = cpe_name(i["id"]) if i["type"] == "cpe" else None
                if name:
                    names.add((name_key(*name), slug))
            for r in p["releases"]:
                cycle = str(r["name"]).lower()
                ends = _day(r["eolFrom"])
                if ends is None and not isinstance(r["isEol"], bool):
                    continue
                cycles[slug, cycle] = (slug, cycle, r["label"], _day(r["releaseDate"]), bool(r["isEol"]), ends, _day(r.get("eoesFrom")))
    except (ValueError, KeyError, TypeError, AttributeError) as e:
        raise FeedError(f"not an endoflife.date product list: {e!r}") from e
    if len(products) < MIN_PRODUCTS or len(cycles) < MIN_CYCLES:
        raise FeedError(f"only {len(products)} products and {len(cycles)} release lines; refused")
    names |= {(name_key(*n), slug) for n, slug in EXTRA_NAMES.items() if slug in products}
    add_extra(products, names, cycles, today or date.today())
    return _day(feed.get("generated_at")), {"products": list(products.values()), "names": sorted(names), "cycles": list(cycles.values())}


def store(cur, data):
    cur.execute("DELETE FROM public.support_products")  # the other two tables cascade; readers see the old data until commit
    _copy(cur, "public.support_products", "slug, label, link", data["products"])
    _copy(cur, "public.support_names", "name_key, slug", data["names"])
    _copy(cur, "public.support_cycles", "slug, cycle, label, released, ended, ends_on, extended_until", data["cycles"])
    return len(data["cycles"])


def main():
    ap = argparse.ArgumentParser(description="Update end-of-support dates")
    ap.add_argument("--force", action="store_true", help="update now")
    args = ap.parse_args()

    conn = connect("SUPPORT_DATES")
    if conn is None:
        return 0
    try:
        with conn, conn.cursor() as cur:
            cur.execute("SELECT to_regclass('public.support_cycles') IS NOT NULL")
            if not cur.fetchone()[0]:
                log("database not upgraded yet (run setup_db.py); skipping")
                return 0
        return 0 if update_source(conn, "support", URLS, parse, store, datetime.now(timezone.utc), args.force) else 1
    finally:
        conn.close()


if __name__ == "__main__":
    sys.exit(main())
