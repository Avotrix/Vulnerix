# Dev deploy: fresh install on the Windows dev host for every PR and merge

`.github/workflows/dev-deploy.yml` deploys Vulnerix from scratch on the dev host (Windows, Docker Desktop)
and tests it:

- **when:** a pull request is opened or updated (not drafts), a pull request is **approved**, a change is
  merged to `main`, or by hand (Actions > Dev deploy > Run workflow)
- **what:** `deploy/dev/redeploy.ps1` removes the previous dev deployment (containers, database, Supabase
  folder, scheduled tasks), copies the code under test, runs `install.py` with no questions, then runs
  `check_install.py --quick` and `deploy/dev/smoke_test.py` (web app, built-in API address, SPA routes,
  API gateway, admin login, admin role, an edge function, CVE table)
- **result:** a comment on the pull request (updated on each run; a merge adds a new one) and the job summary.
  A failed check fails the job, so it can be made a required check in branch protection.

Pull requests from forks never run on the host: the job is skipped for them.

Containers of other projects are never removed. Vulnerix uses fixed container names (`supabase-db`,
`supabase-kong`, ...), so if another Supabase install on the host holds them, the run stops with a message
and changes nothing.

## One-time setup of the host (192.168.102.1)

The host is on a private network, so GitHub's own runners cannot reach it. A **self-hosted runner** on the
host picks up the job instead. It only makes outgoing HTTPS connections to GitHub; nothing is opened inbound.

1. Install on the host (the VM needs nested virtualization, CPU type `host`): Docker Desktop (WSL 2
   backend, "Start Docker Desktop when you sign in" on), Git for Windows, Python 3.12 ("Add python.exe to
   PATH"; not 3.13+ while `psycopg2-binary` is 2.9.9), PowerShell 7:

   ```powershell
   winget install -e --id Docker.DockerDesktop
   winget install -e --id Git.Git
   winget install -e --id Python.Python.3.12
   winget install -e --id Microsoft.PowerShell
   ```

2. Runner: GitHub > Avotrix/Vulnerix > Settings > Actions > Runners > **New self-hosted runner** > Windows.
   Download and extract it to `C:\actions-runner`, then configure it without a service:

   ```powershell
   .\config.cmd --unattended --url https://github.com/Avotrix/Vulnerix --token <token> --name vulnerix-dev-102-1 --labels vulnerix-dev --work _work --replace
   ```

   Docker Desktop only runs inside a signed-in session, so the runner runs there too: a scheduled task
   starts `C:\actions-runner\run.cmd` **at log on** of the admin account, **with highest privileges**
   (the installer registers Task Scheduler jobs as SYSTEM). Keep that account signed in: disconnect from
   Remote Desktop instead of signing out. Sleep is off, and Windows Update does not restart the host while
   someone is signed in. After a restart, sign in once and everything starts again.

3. Secrets: keep them on the host in `C:\vulnerix-dev-secrets\`, or as repository secrets (Settings > Secrets and variables > Actions > Secrets):

   | Secret | Value |
   |---|---|
   | `NVD_API_KEY` | optional if the key is in `C:\vulnerix-dev-secrets\nvd-api-key.txt` on the host (Administrators only); the secret wins when both exist. The installer checks the key with NVD |
   | `DEV_ADMIN_PASSWORD` | optional. Without it, the first run generates a password for the dev admin account and keeps it on the host in `C:\vulnerix-dev-secrets\admin-password.txt` (Administrators only). If set: 12+ characters, upper, lower, digit, special; not containing `admin`, `password`, `vulnerix` |

4. Optional repository variables (same page, Variables tab):

   | Variable | Default |
   |---|---|
   | `DEV_HOST` | `192.168.102.1` (address users open; the web app is built with it) |
   | `DEV_ADMIN_EMAIL` | `admin@vulnerix.dev` |

5. Recommended for a public repository: Settings > Actions > General > *Fork pull request workflows from
   outside collaborators* > **Require approval for all outside collaborators**.

## On the host

- Deployment folder: `C:\vulnerix-dev\` (`Vulnerix\` and `supabase\`). It is wiped on every run.
- Web app `http://192.168.102.1:8080`, API `http://192.168.102.1:8000`. Ports 8080, 8000, 8443 and 5433 must be
  free; allow 8080 and 8000 in Windows Firewall to open the app from other PCs.
- Mail is off and Supabase Studio is stopped. The first CVE download covers the current year only.
- Runs queue one at a time. A run takes about 10 to 20 minutes.
