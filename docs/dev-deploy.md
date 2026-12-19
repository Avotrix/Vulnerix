# Dev deploy: fresh install on the dev host for every PR and merge

`.github/workflows/dev-deploy.yml` deploys Vulnerix from scratch on the dev host and tests it:

- **when:** a pull request is opened or updated (not drafts), a pull request is **approved**, a change is
  merged to `main`, or by hand (Actions > Dev deploy > Run workflow)
- **what:** `deploy/dev/redeploy.sh` (Linux) removes the previous dev deployment (containers, database,
  Supabase folder, cron jobs), copies the code under test, runs `install.py` with no questions, then runs
  `check_install.py --quick` and `deploy/dev/smoke_test.py` (web app, built-in API address, SPA routes,
  API gateway, admin login, admin role, an edge function, CVE table)
- **result:** a comment on the pull request (updated on each run; a merge adds a new one) and the job summary.
  A failed check fails the job, so it can be made a required check in branch protection.

Pull requests from forks never run on the host: the job is skipped for them.

Containers of other projects are never removed. Vulnerix uses fixed container names (`supabase-db`,
`supabase-kong`, ...) and the installer always removes `supabase-pooler`, so the host must not run another
Supabase. If one holds those names, the run stops with a message and changes nothing.

## The dev host

Ubuntu 22.04 VM `vulnerix-dev` (Proxmox VM 102 on lisbon), **192.168.101.2**. A Linux VM needs no nested
virtualization and starts everything at boot with nobody signed in. (Docker Desktop on a Windows Proxmox
VM was tried and dropped: enabling the Windows hypervisor crashed the VM at boot, stop code 0x7E.
`deploy/dev/redeploy.ps1` stays for a Windows host with working Docker.)

## One-time setup

1. Copy `deploy/dev/setup-linux-host.sh` to the host and run it with a runner registration token
   (GitHub > Settings > Actions > Runners > New self-hosted runner; valid one hour):

   ```bash
   sudo bash setup-linux-host.sh <token>
   ```

   It installs Docker Engine + Compose v2 from Docker's apt repository, git, python3 + venv and cron, adds the
   user to the `docker` group, and installs the runner as a systemd service with the label `vulnerix-dev`.

2. Secrets (Settings > Secrets and variables > Actions):

   | Secret | Value |
   |---|---|
   | `NVD_API_KEY` | an NVD API key (the installer checks it with NVD). Or put it in `~/.vulnerix-dev-secrets/nvd-api-key.txt` on the host |
   | `DEV_ADMIN_PASSWORD` | optional. Without it the first run generates a password for the dev admin account and keeps it in `~/.vulnerix-dev-secrets/admin-password.txt` on the host (mode 600). If set: 12+ characters, upper, lower, digit, special; not containing `admin`, `password`, `vulnerix` |

3. Optional variables: `DEV_HOST` (default `192.168.101.2`, the address the web app is built with) and
   `DEV_ADMIN_EMAIL` (default `admin@vulnerix.dev`).

4. Recommended for a public repository: Settings > Actions > General > *Fork pull request workflows from
   outside collaborators* > **Require approval for all outside collaborators**.

## On the host

- Deployment folder: `~/vulnerix-dev/` (`Vulnerix/` and `supabase/`). It is wiped on every run.
- Web app `http://192.168.101.2:8080`, API `http://192.168.101.2:8000`. Ports 8080, 8000, 8443 and 5433 must be free.
- Mail is off and Supabase Studio is stopped. The first CVE download covers the current year only.
- Runs queue one at a time. A run takes about 10 to 20 minutes.
