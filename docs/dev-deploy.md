# Dev deploy: fresh install on the dev Docker host for every PR and merge

`.github/workflows/dev-deploy.yml` deploys Vulnerix from scratch on the dev Docker host and tests it:

- **when:** a pull request is opened or updated (not drafts), a pull request is **approved**, a change is
  merged to `main`, or by hand (Actions > Dev deploy > Run workflow)
- **what:** `deploy/dev/redeploy.sh` removes the previous dev deployment (containers, database, Supabase
  folder, cron jobs), copies the code under test, runs `install.py` with no questions, then runs
  `check_install.py --quick` and `deploy/dev/smoke_test.py` (web app, built-in API address, SPA routes,
  API gateway, admin login, admin role, an edge function, CVE table)
- **result:** a comment on the pull request (updated on each run; a merge adds a new one) and the job summary.
  A failed check fails the job, so it can be made a required check in branch protection.

Pull requests from forks never run on the host: the job is skipped for them.

## One-time setup of the host (192.168.100.33)

The host is on a private network, so GitHub's own runners cannot reach it. A **self-hosted runner** on the
host picks up the job instead. It only makes outgoing HTTPS connections to GitHub; nothing is opened inbound.

1. Prerequisites (Ubuntu/Debian):

   ```bash
   sudo apt install -y git python3 python3-venv cron curl
   # Docker Engine + Compose v2: https://docs.docker.com/engine/install/
   sudo useradd -m -s /bin/bash vxrunner
   sudo usermod -aG docker vxrunner
   ```

2. Install the runner as that user: GitHub > Avotrix/Vulnerix > Settings > Actions > Runners >
   **New self-hosted runner** > Linux, and run the commands shown there as `vxrunner`. When
   `config.sh` asks for labels, add **`vulnerix-dev`**. Then install it as a service:

   ```bash
   sudo ./svc.sh install vxrunner && sudo ./svc.sh start
   ```

3. Repository secrets (Settings > Secrets and variables > Actions > Secrets):

   | Secret | Value |
   |---|---|
   | `NVD_API_KEY` | an NVD API key (the installer checks it with NVD) |
   | `DEV_ADMIN_PASSWORD` | password of the dev admin account: 12+ characters, upper, lower, digit, special; not containing `admin`, `password`, `vulnerix` |

4. Optional repository variables (same page, Variables tab):

   | Variable | Default |
   |---|---|
   | `DEV_HOST` | `192.168.100.33` (address users open; the web app is built with it) |
   | `DEV_ADMIN_EMAIL` | `admin@vulnerix.dev` |

5. Recommended for a public repository: Settings > Actions > General > *Fork pull request workflows from
   outside collaborators* > **Require approval for all outside collaborators**.

## On the host

- Deployment folder: `~vxrunner/vulnerix-dev/` (`Vulnerix/` and `supabase/`). It is wiped on every run.
- Web app `http://192.168.100.33:8080`, API `http://192.168.100.33:8000`. Ports 8080, 8000, 8443 and 5433 must be free.
- Mail is off and Supabase Studio is stopped. The first CVE download covers the current year only, so it
  finishes quickly.
- Any container named `supabase-*` or `vulnerix-frontend` on the host is removed before each deployment
  (their database files on disk are not touched, except those under the deployment folder).
- Runs queue one at a time. A run takes about 10 to 20 minutes.
