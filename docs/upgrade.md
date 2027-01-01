# Upgrade Vulnerix

[Back to README](../README.md)

## Upgrade

Back up the database first:
- Linux: `docker exec supabase-db pg_dump -U postgres -d postgres -Fc > /root/vulnerix_before_upgrade.dump`
- Windows: `docker exec supabase-db pg_dump -U postgres -d postgres -Fc -f /tmp/before.dump ; docker cp supabase-db:/tmp/before.dump C:\Vulnerix\vulnerix_before_upgrade.dump`

Check Python next. v3.1.0 needs Python 3.10 or newer (earlier versions ran on Python 3.8). Check with `python3 --version` on Linux or `python --version` on Windows. On an older Python the installer stops with a message before it changes anything. Update Python, then run the installer again.

### From an earlier v2.0.1 or v3.x package

1. Unzip the new package over the existing `Vulnerix` folder (same path). Your `.env`, `.venv`, logs and the Supabase folder are not in the package, so they are kept.
   - Linux: `cd /opt/vulnerix && sudo unzip -o /path/to/Vulnerix-v3.3.0.zip`
   - Windows: `Expand-Archive C:\path\to\Vulnerix-v3.3.0.zip -DestinationPath C:\Vulnerix -Force`
2. Run the installer again. Saved answers are offered as defaults (press Enter).
3. What the installer does on such an upgrade:
   - removes files and edge functions that the new package no longer ships (for example the unused Splunk function);
   - applies only the new database migrations (finished ones are recorded in `vulnerix_schema_migrations` and skipped);
   - rebuilds the Python environment (`.venv`) if it was made with a Python older than 3.10. If the old `.venv` can't be removed, for example because a Windows scheduled task is using it, the installer stops with "Could not remove the old Python environment (.venv)". Stop the Vulnerix scheduled tasks, delete the `.venv` folder, and run the installer again;
   - redeploys all edge functions and rebuilds the web app;
   - applies the signup rules: email code always required; signup closed while mail is off;
   - asks for the admin password only if the admin account does not exist yet (otherwise the account and its password are kept);
   - asks about Supabase Studio again.
4. Accounts created by an earlier package while mail was off were confirmed without a code. Review them in Admin > User Management and delete any you do not know.

### From v2.0

1. Unzip v2.0.1 over a copy of your Vulnerix folder (keep your `.env`). Note: v2.0 installs on Postgres 15 keep working; a fresh v2.0.1 install uses Postgres 17 (Supabase v0.7.2).
2. If your Supabase folder is not `../supabase/docker` next to the Vulnerix folder (v2.0 used `Supabase/docker`), tell the installer where it is: Linux `sudo SUPABASE_DOCKER_DIR=/path/to/Supabase/docker bash install.sh`, Windows `$env:SUPABASE_DOCKER_DIR="C:\path\to\Supabase\docker"` before `.\install.ps1`.
3. If you added a `db` port mapping to the Supabase `docker-compose.yml` by hand, remove it (the bundled `docker-compose.override.yml` publishes the database on `127.0.0.1:5433`).
4. Run the installer. It keeps your existing Supabase keys and `.env` values, applies the new database migrations (changes that are already in the database are recorded and skipped) and redeploys the functions.
5. Use v3.2.1 or newer for this upgrade. With v3.2.0 and earlier packages, the installer emptied the CVE match results of a v2.0 database and then stopped.
6. If the installer says that database objects belong to another database user, nothing was changed yet. Make a backup, run the lines it shows, then run the installer again.
7. If your Supabase `.env` still has the public demo keys (`iss=supabase-demo`), the installer stops: those keys let anyone take over the database. Rotate them first.
