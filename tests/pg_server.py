"""A throw-away PostgreSQL for tests of the SQL. Skip with @unittest.skipUnless(PG, ...) if none is installed."""
import glob
import os
import shutil
import subprocess
import tempfile
import unittest

PG = sorted(glob.glob("/usr/lib/postgresql/*/bin"))[-1:]


class PgServer(unittest.TestCase):
    """cls.conn: connection as the superuser; cls.dir: socket folder for more connections."""

    @classmethod
    def setUpClass(cls):
        import psycopg2
        cls.dir = tempfile.mkdtemp(prefix="vxpg")
        cls.addClassCleanup(shutil.rmtree, cls.dir, True)
        cls.run_as = []
        if os.geteuid() == 0:  # PostgreSQL refuses to run as root
            shutil.chown(cls.dir, "postgres")
            cls.run_as = ["runuser", "-u", "postgres", "--"]
        data = f"{cls.dir}/data"
        cls.pg("initdb", "-D", data, "-U", "postgres", "-A", "trust", "--locale=C.UTF-8")
        cls.addClassCleanup(cls.pg, "pg_ctl", "-D", data, "-m", "immediate", "stop")
        cls.pg("pg_ctl", "-D", data, "-w", "-l", f"{cls.dir}/log", "-o", f"-k {cls.dir} -c listen_addresses=''", "start")
        cls.conn = psycopg2.connect(host=cls.dir, user="postgres", dbname="postgres")
        cls.conn.autocommit = True
        cls.addClassCleanup(cls.conn.close)

    @classmethod
    def pg(cls, tool, *args):
        subprocess.run([*cls.run_as, f"{PG[0]}/{tool}", *args], check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, cwd="/")
