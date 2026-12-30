#!/usr/bin/env python3
"""
Vulnerix database setup (v2.0.1)

Runs every SQL file in supabase/migrations in filename order, each in its own
transaction, and records what was applied in public.vulnerix_schema_migrations,
so a re-run only applies new files. Then applies grants and (optionally) makes
ADMIN_EMAIL an admin.

Usage:
  python3 setup_db.py              run migrations + grants + admin step
  python3 setup_db.py --dry-run    test the DB connection and list pending files
  python3 setup_db.py --admin-only only the admin step (after you change ADMIN_EMAIL)
"""

import argparse
import os
import re
import sys
from pathlib import Path

try:
    import psycopg2
except ImportError:
    print("[ERROR] psycopg2-binary not installed. Run: python3 -m pip install -r requirements.txt")
    sys.exit(1)
try:
    from dotenv import load_dotenv
except ImportError:
    print("[ERROR] python-dotenv not installed. Run: python3 -m pip install -r requirements.txt")
    sys.exit(1)

HERE = Path(__file__).resolve().parent
load_dotenv(dotenv_path=HERE / ".env")
MIGRATIONS_DIR = HERE / "supabase" / "migrations"

# Files written before v2.0.1 were not idempotent. On a database that already has
# them (upgrade from v2.0), "already exists" means "applied before".
LEGACY_LAST = "20261012"

# v2.0 and older kept no record of applied migrations. Running those files again is
# not harmless: 20260520 empties tech_stack_results, 20260522 fails on the newer
# match_nvd_cves, 20260523 brings back a stricter unique key and 20260916150000
# overwrites the alert severities people chose. So each old file has a check that is
# true when its change is already in the database; those files are recorded, not run.
# 20260916130000 (replaces one function) and 20261013 and later are safe to re-run.
_COLUMN = ("EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' "
           "AND table_name='{}' AND column_name='{}')")
_TABLE = "to_regclass('public.{}') IS NOT NULL"
_FUNCTION = "EXISTS (SELECT 1 FROM pg_proc WHERE pronamespace='public'::regnamespace AND proname='{}')"
_CONSTRAINT = "EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid=to_regclass('public.{}') AND conname='{}'{})"
APPLIED_CHECKS = {
    "20260301000000_full_schema.sql": _TABLE.format("tech_stack"),
    "20260520000000_tech_stack_results_nvd.sql": _CONSTRAINT.format("tech_stack_results", "uq_tech_stack_results_match", ""),
    "20260521000000_cert_in_cves.sql": _TABLE.format("cert_in_cves") + " AND " + _FUNCTION.format("match_cert_in_cves"),
    "20260522000000_match_nvd_cves_rpc.sql": _TABLE.format("nvd_cves") + " AND " + _FUNCTION.format("match_nvd_cves"),
    "20260523000000_unique_tech_stack.sql": _CONSTRAINT.format("tech_stack", "uq_tech_stack_entry", ""),
    "20260524000000_cascade_delete_results.sql":
        "EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid=to_regclass('public.tech_stack') AND tgname='trg_delete_tech_stack_results')",
    "20260525000000_demo_requests.sql": _TABLE.format("demo_requests"),
    "20260526000000_check_user_exists.sql": _FUNCTION.format("check_user_exists"),
    "20260527000000_contact_messages.sql": _TABLE.format("contact_messages"),
    # the function must return cpe_matches; the column alone can come from nvd_fetcher.py
    "20260528000000_nvd_version_ranges.sql": _COLUMN.format("nvd_cves", "cpe_matches") +
        " AND EXISTS (SELECT 1 FROM pg_proc WHERE pronamespace='public'::regnamespace"
        " AND proname='match_nvd_cves' AND 'cpe_matches' = ANY (proargnames))",
    "20260916000000_tech_stack_org_identity.sql":
        _CONSTRAINT.format("tech_stack", "uq_tech_stack_entry", " AND pg_get_constraintdef(oid) LIKE '%org_name%'"),
    "20260916120000_admin_read_policies.sql":
        "EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='tech_stack' AND policyname='Admins can view all tech stack')",
    "20260916140000_system_metrics_rpc.sql": _FUNCTION.format("get_system_metrics"),
    "20260916150000_notification_prefs.sql": _COLUMN.format("user_settings", "severities"),
    "20260916160000_sent_notifications.sql": _TABLE.format("sent_notifications"),
    "20260917_add_cron_schedule.sql": _COLUMN.format("user_settings", "cron_schedule_type"),
    "20261007_ai_provider.sql": _TABLE.format("ai_provider_config"),
}

TRACKING_SQL = """
CREATE TABLE IF NOT EXISTS public.vulnerix_schema_migrations (
    name text PRIMARY KEY,
    applied_at timestamptz NOT NULL DEFAULT now(),
    note text
);
REVOKE ALL ON TABLE public.vulnerix_schema_migrations FROM anon, authenticated;
"""

POST_SETUP_SQL = """
ALTER TABLE IF EXISTS public.nvd_cves     OWNER TO postgres;
ALTER TABLE IF EXISTS public.cert_in_cves OWNER TO postgres;
GRANT ALL    ON public.nvd_cves, public.cert_in_cves TO postgres;
GRANT SELECT ON public.nvd_cves, public.cert_in_cves TO anon, authenticated, service_role;
GRANT ALL    ON public.tech_stack_results TO service_role;
GRANT EXECUTE ON FUNCTION public.match_nvd_cves(text, text, text, integer, timestamp with time zone) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.match_cert_in_cves(text, text, integer) TO authenticated, service_role;
"""


# Tables, views, sequences and functions in public that belong to a role this connection cannot act as
# (made by hand as supabase_admin, for example). Objects that belong to an extension are left out.
NOT_OWNED_SQL = """
SELECT c.relname, format('ALTER TABLE public.%I OWNER TO %I;', c.relname, current_user)
FROM pg_class c
WHERE c.relnamespace = 'public'::regnamespace AND c.relkind IN ('r', 'p', 'v', 'm', 'S')
  AND NOT pg_has_role(c.relowner, 'USAGE')
  AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.classid = 'pg_class'::regclass AND d.objid = c.oid AND d.deptype IN ('e', 'a', 'i'))
UNION ALL
SELECT p.proname, format('ALTER ROUTINE public.%I(%s) OWNER TO %I;', p.proname, pg_get_function_identity_arguments(p.oid), current_user)
FROM pg_proc p
WHERE p.pronamespace = 'public'::regnamespace AND NOT pg_has_role(p.proowner, 'USAGE')
  AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.classid = 'pg_proc'::regclass AND d.objid = p.oid AND d.deptype = 'e')
ORDER BY 1, 2
"""


def env(name, default=""):
    return (os.getenv(name) or default).strip()


def connect():
    try:
        conn = psycopg2.connect(
            host=env("POSTGRES_HOST", "localhost"),
            port=int(env("POSTGRES_PORT", "5433")),
            dbname=env("POSTGRES_DB", "postgres"),
            user=env("POSTGRES_USER", "postgres"),
            password=env("POSTGRES_PASSWORD"),
            connect_timeout=10,
        )
    except psycopg2.OperationalError as e:
        print(f"[ERROR] Cannot connect to PostgreSQL at {env('POSTGRES_HOST','localhost')}:{env('POSTGRES_PORT','5433')}: {str(e).strip()}")
        print("        Check POSTGRES_PORT/POSTGRES_PASSWORD in .env and that the db port is published (see docs/install.md).")
        sys.exit(1)
    conn.autocommit = False
    return conn


def applied_set(conn):
    with conn.cursor() as cur:
        cur.execute(TRACKING_SQL)
        cur.execute("SELECT name FROM public.vulnerix_schema_migrations")
        names = {r[0] for r in cur.fetchall()}
    conn.commit()
    return names


def record(conn, name, note=None):
    with conn.cursor() as cur:
        cur.execute("INSERT INTO public.vulnerix_schema_migrations (name, note) VALUES (%s, %s) ON CONFLICT (name) DO NOTHING", (name, note))
    conn.commit()


def already_in_database(conn, names):
    """Of the given migration files, those whose change is in the database although no record
    says so (see APPLIED_CHECKS). Checked before anything runs, so a new database has none."""
    found = set()
    with conn.cursor() as cur:
        for name in names:
            if name in APPLIED_CHECKS:
                cur.execute("SELECT " + APPLIED_CHECKS[name])
                if cur.fetchone()[0]:
                    found.add(name)
    conn.commit()
    return found


def ownership_fixes(conn, sql_texts):
    """ALTER statements for objects that the given SQL changes but this role does not own. Postgres would
    refuse those changes partway through, after earlier files were already applied."""
    with conn.cursor() as cur:
        cur.execute(NOT_OWNED_SQL)
        rows = cur.fetchall()
    conn.commit()
    words = set(re.findall(r"\w+", " ".join(sql_texts)))
    return [stmt for name, stmt in rows if name in words]


def run_file(conn, path):
    return run_sql(conn, path.read_text(encoding="utf-8-sig"))


def run_sql(conn, sql):
    if "\\restrict" in sql or "\\unrestrict" in sql:
        return False, "contains psql meta-commands (\\restrict); not plain SQL"
    try:
        with conn.cursor() as cur:
            cur.execute(sql)
        conn.commit()
        return True, None
    except psycopg2.Error as e:
        conn.rollback()
        return False, (e.pgerror or str(e)).strip()


def admin_step(conn):
    """Save ADMIN_EMAIL in the DB (vulnerix_config). The DB trigger then makes that
    account admin as soon as it exists. If the user already exists and is
    confirmed, grant now. Granting only happens while no admin exists, except with
    --admin-only (explicit command)."""
    email = env("ADMIN_EMAIL")
    if not email or email.lower() in ("admin@example.com", "your-admin-email"):
        print("[Admin] ADMIN_EMAIL is not set in .env - skipped. Set it, then run: python setup_db.py --admin-only")
        return True
    with conn.cursor() as cur:
        cur.execute("SELECT to_regclass('public.vulnerix_config') IS NOT NULL")
        if cur.fetchone()[0]:
            cur.execute("INSERT INTO public.vulnerix_config (k, v, updated_at) VALUES ('admin_email', lower(%s), now()) "
                        "ON CONFLICT (k) DO UPDATE SET v = EXCLUDED.v, updated_at = now()", (email,))
        cur.execute("SELECT id, email_confirmed_at IS NOT NULL FROM auth.users WHERE lower(email) = lower(%s)", (email,))
        row = cur.fetchone()
        if not row:
            conn.commit()
            print("[Admin] Saved. The ADMIN_EMAIL account gets the admin role as soon as it exists (the installer creates it).")
            return True
        if not row[1]:
            conn.commit()
            print("[Admin] Saved. The ADMIN_EMAIL user becomes admin as soon as its email is confirmed.")
            return True
        cur.execute("INSERT INTO public.user_roles (user_id, role) VALUES (%s, 'admin') ON CONFLICT (user_id, role) DO NOTHING", (row[0],))
    conn.commit()
    print("[Admin] ADMIN_EMAIL user has the admin role.")
    return True


def main():
    ap = argparse.ArgumentParser(description="Run Vulnerix DB migrations")
    ap.add_argument("--dry-run", action="store_true", help="test the connection and list pending migrations")
    ap.add_argument("--admin-only", action="store_true", help="only grant admin to ADMIN_EMAIL")
    args = ap.parse_args()

    conn = connect()
    print(f"[DB] Connected to {env('POSTGRES_HOST','localhost')}:{env('POSTGRES_PORT','5433')}/{env('POSTGRES_DB','postgres')}")
    if args.admin_only:
        admin_step(conn)
        conn.close()
        return

    files = sorted(p for p in MIGRATIONS_DIR.glob("*.sql") if p.is_file())
    done = applied_set(conn)
    pending = [p for p in files if p.name not in done]
    print(f"[DB] {len(files)} migration files, {len(done)} already recorded, {len(pending)} to apply")
    present = already_in_database(conn, [p.name for p in pending])
    fixes = ownership_fixes(conn, [p.read_text(encoding="utf-8-sig") for p in pending if p.name not in present]
                            + [POST_SETUP_SQL]) if pending else []
    if fixes:
        print(f"[ERROR] {len(fixes)} database objects belong to another database user, so the update would stop halfway.")
        print("        No update was applied. Make a backup, then run these lines as supabase_admin and start again:")
        print("        docker exec -it supabase-db psql -U supabase_admin -d postgres\n")
        for stmt in fixes:
            print(f"  {stmt}")
        if not args.dry_run:
            conn.close()
            sys.exit(1)
    if args.dry_run:
        for p in pending:
            print(f"  pending: {p.name}" + (" (already in the database: will be recorded, not run)" if p.name in present else ""))
        conn.close()
        print("[Setup] Dry run - nothing changed.")
        return

    ok = True
    for p in pending:
        if p.name in present:
            record(conn, p.name, "already in the database (made by an older version)")
            print(f"  [SKIP] {p.name}: already in the database")
            continue
        good, err = run_file(conn, p)
        if good:
            record(conn, p.name)
            print(f"  [OK]   {p.name}")
        elif err and "already exists" in err.lower() and p.name[:8] <= LEGACY_LAST:
            record(conn, p.name, "objects already existed (pre-v2.0.1 database)")
            print(f"  [SKIP] {p.name}: objects already exist (applied before)")
        else:
            print(f"  [FAIL] {p.name}: {err}")
            ok = False
            break

    if ok:
        good, err = run_sql(conn, POST_SETUP_SQL)
        print("  [OK]   grants" if good else f"  [FAIL] grants: {err}")
        ok = ok and good
    if ok:
        admin_step(conn)
    conn.close()
    if ok:
        print("\n[Setup] Database ready.")
    else:
        print("\n[Setup] Stopped at the failed migration above. Nothing after it was applied.")
        sys.exit(1)


if __name__ == "__main__":
    main()
