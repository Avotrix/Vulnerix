# Vulnerix v3.0.0

[![License: AGPL v3](https://img.shields.io/badge/License-AGPL_v3-blue.svg)](LICENSE)

**Supported agents in this release: Windows.** Agent installers are in the `download/` folder (latest version only, checksums in `download/SHA256SUMS`).

## Add a machine (asset)

1. Install Vulnerix (see [Install](#install)) and sign in.
2. Open **Assets > Add Asset**, choose the client and the operating system.
3. Copy the matching installer from `download/` to the machine and run the install command shown in Add Asset (it includes this server's address and the enrollment token).
4. The machine appears under **Assets** within a few minutes.

## Plans

Each account has one plan. **Free:** up to 10 assets in total across all clients. **Basic:** 50. **Advance:** 100. To upgrade, open **Pricing** and use **Contact us about a plan**; Avotrix support (support@avotrix.com) enables the plan for your account.

## What's new

See [RELEASE_NOTES_v3.0.0.md](RELEASE_NOTES_v3.0.0.md). Upgrading from v2.0.1: see [Upgrade](#upgrade).

<p align="center">
  <img width="700" height="259" alt="Vulnerix" src="https://github.com/user-attachments/assets/e6b414d0-b73f-45f0-b40c-54922559d0f9" />
</p>

# What is Vulnerix?

Vulnerix is an open-source vulnerability intelligence and reporting platform. It matches your tech stack against NVD CVEs and CERT-In advisories and tells you, by email and on a dashboard, which of your products and versions are affected.

Open source gave us the foundation. This is our way of giving back, built for Indian MSMEs.
* Maps your tech stack against NVD and CERT-In advisories
* Dashboard and email alerts for MSMEs and MSSPs
* Free, open source, community driven

Note: Vulnerix collect minimum telemetry ping to help us understand product usage and improve the software.

Version: **3.0.0**. What changed: [CHANGELOG.md](CHANGELOG.md).

# Demo

https://github.com/user-attachments/assets/2ebc7bae-6002-4256-91c9-f12d3b05a498

---

# Install

One installer for Linux and Windows. It asks all its questions at the start (more only if you set up mail now) and then does everything else on its own.

**You run 3 things:** unzip, start the installer, log in with the admin account it created. Nothing else is manual.

## Before you start

| You need | Linux server | Windows PC |
|---|---|---|
| Operating system | Ubuntu 22.04+ or Debian 12+ | Windows 10 / 11 |
| Docker | Docker Engine + Compose plugin | Docker Desktop (running) |
| Git | `apt install git` | Git for Windows |
| Python 3.8+ | `apt install python3 python3-venv` | python.org installer, tick "Add python.exe to PATH" |
| Hardware | 4 GB RAM, 20 GB free disk | same |
| Database | Postgres 17 (comes with Supabase v0.7.2, nothing to install) | same |
| **NVD API key** | **required** | **required** |

**NVD API key is required.** Without it no CVE is downloaded and nothing is ever matched. It is free: request it at https://nvd.nist.gov/developers/request-an-api-key. The key arrives by email within a few minutes. The installer checks the key with NVD; a wrong key is asked again.

**The first CVE download takes time.** After the install finishes, the first download of CVEs runs in the background for about **15-45 minutes** (more years = longer; NVD can also be slow). You can log in and add your tech stack meanwhile. Matches appear when the download is done.

Ports used: **8080** (web app), **8000** and **8443** (API), **5433** (database, this machine only).
- The installer tests every port first (also Windows reserved port ranges). If 8080 or 8000 is taken by another program, the question already suggests the next free port; press Enter to take it.
- 8443 and 5433 are not asked: if they are taken, the next free port is used automatically and saved.
- Ports used by this Vulnerix install itself (re-running the installer) are kept.

**Older installs are handled automatically.** If an incomplete or different-version Supabase copy is in the Supabase folder, the installer stops it and renames the folder to `supabase.old-<date>` (nothing is deleted), then downloads a fresh copy. If that copy already holds a database, the installer asks first: Enter keeps it and upgrades Vulnerix on it, F moves it aside and starts with an empty database. Supabase containers left over from another folder are removed after you confirm. Re-running the installer on the same install keeps everything.

## Linux

```bash
sudo mkdir -p /opt/vulnerix && cd /opt/vulnerix
sudo unzip /path/to/Vulnerix-v3.0.0.zip       # creates /opt/vulnerix/Vulnerix
cd Vulnerix
sudo bash install.sh
```

## Windows (PowerShell)

Start Docker Desktop first and wait until it shows "Engine running". Then in PowerShell:

```powershell
mkdir C:\Vulnerix ; cd C:\Vulnerix
Expand-Archive C:\path\to\Vulnerix-v3.0.0.zip -DestinationPath C:\Vulnerix   # creates C:\Vulnerix\Vulnerix
cd C:\Vulnerix\Vulnerix
powershell -ExecutionPolicy Bypass -File .\install.ps1
```

## What the installer asks

All questions come at the start. After the last answer the install runs on its own (10-20 minutes) and you can walk away.

| # | Question | Press Enter for | Other answers |
|---|---|---|---|
| 1 | Web app port | 8080 | any free port number |
| 2 | API port | 8000 | any free port number |
| 3 | Web address users will open | this machine on the network, e.g. `http://192.168.1.10:8080` | `L` = this computer only (`http://localhost:8080`), or a full address like `https://vulnerix.yourcompany.com` |
| 4 | Admin email | the saved value on a re-run | **required**. The installer creates this account; it is the only account created without an email code |
| 4a | Admin password | - | asked only when the admin account does not exist yet. 12+ characters with uppercase, lowercase, a digit and a special character; shown while typing, not saved in any file |
| 5 | NVD API key | **cannot be skipped**: the installer does not go on until NVD accepts the key. Shown on screen so you can see what you paste. Paste with a right-click, then press Enter. A key looks like `12345678-ABCD-1234-ABCD-1234567890AB` (with hyphens) | |
| 6 | First CVE year | two years back | 2019 up to this year; the installer shows the size and time first |
| 7 | Set up email now? | No | Yes: the mail questions follow (see Email). Without mail nobody can sign up; only the admin account works |
| 8 | Keep Supabase Studio running? | No (stopped) | Yes keeps the database admin web page running (see Supabase Studio) |

First CVE download, rough size and time (shown by the installer for your choice):

| From | CVEs | Disk | Time |
|---|---|---|---|
| this year only | ~100,000 | ~410 MB | ~10 min |
| two years back (default) | ~190,000 | ~770 MB | ~20 min |
| 2019 | ~300,000 | ~1.2 GB | ~30+ min |

Older years can be added later (see "Common changes").

Every answer is checked on the spot: a wrong value (text instead of a number, an address without `http://`, a bad email, a year out of range, a port in use) is refused and asked again. Mail logins are tested immediately. The installer stops only on a real problem (Docker not running, invalid NVD key you do not want to re-enter) and tells you what to fix. Run it again after fixing; finished steps are skipped and saved settings are offered as defaults.

## Mail questions (only if you answered Yes to question 7)

| # | Question | Press Enter for |
|---|---|---|
| 8 | Which mail service: 1 Gmail, 2 Microsoft 365 Graph, 3 Microsoft 365 SMTP, 4 other SMTP, 5 no mail | 5 (no mail) |
| 9 | Sender email address | - |
| 10 | Where contact-form / demo-request mails go | the sender address |
| 11 | Sender name shown in mails | Vulnerix |
| 12+ | Gmail / SMTP: host, port, username, password. Graph: tenant ID, client ID, client secret | host and port are pre-filled for Gmail and Microsoft 365 |

Before the mail questions the installer shows what to prepare for the chosen service (see Email below). The login is tested right away.

With mail set up, signup is open and every new user must enter the 6-digit code from the verification mail (valid 10 minutes).

## What the installer does (after the questions)

| Step | What happens | Time |
|---|---|---|
| 1 | Checks Docker, Docker Compose, Git, Python; moves an older Supabase copy aside, removes clashing old containers (asks first) | seconds |
| 2 | The questions above | your time |
| 3 | Downloads Supabase self-hosted (tag `self-hosted/v0.7.2`) next to the Vulnerix folder | 1 min |
| 4 | Creates new secrets for Supabase (never the public demo keys) and writes the Supabase `.env` | seconds |
| 5 | Starts Supabase (database, API, auth, functions) and waits until it is healthy | 2-5 min |
| 6 | Writes the Vulnerix `.env`, creates a Python environment (`.venv`) and installs the packages | 1 min |
| 7 | Creates the database tables (`setup_db.py`) and the admin account (email already confirmed, admin role) | seconds |
| 8 | Deploys the edge functions | seconds |
| 9 | Builds and starts the web app | 2-5 min |
| 10 | Schedules the jobs (cron on Linux, Task Scheduler on Windows) | seconds |
| 11 | Mail: saves the settings, restarts mail services, sends a test mail (if chosen) | seconds |
| 12 | Starts the first CVE download in the background and runs `check_install.py` | download runs on |

At the end it prints the web address, the admin login, whether new users can sign up, where the progress log is, and the two settings files.

If anything stops the installer, it prints `[STOP]` with what to fix. Fix it and run the same command again.

## After the install

1. Open the web address and log in with the admin email and the password you entered in the installer.
2. Go to **Tech Stack** and add your products, for example vendor `fortinet`, product `fortios`, version `7.2.8`.
3. Check the install any time:
   - Linux: `sudo .venv/bin/python check_install.py`
   - Windows: `.venv\Scripts\python check_install.py`

**Signup rules.** Without mail, signup is closed: only the admin account works and no alert or password-reset mail is sent. After `configure_mail.py` sets up mail, signup opens and every new user confirms a 6-digit email code. Nobody, including the admin, can create an account that skips the code.

---

# Email (now or later)

Run the mail setup any time. It asks a few questions, saves the values, restarts the two mail services and sends a test mail.

- Linux: `cd /opt/vulnerix/Vulnerix && sudo python3 configure_mail.py`
- Windows: `cd C:\Vulnerix\Vulnerix ; python configure_mail.py`

What you need before choosing:

| Choice | Prepare first | The installer asks |
|---|---|---|
| 1 Gmail | 2-Step Verification ON (myaccount.google.com/security), then an App Password at myaccount.google.com/apppasswords (16 characters; the normal Gmail password does not work). About 500 mails/day. | sender Gmail address, App Password |
| 2 Microsoft 365 - Graph (recommended) | A licensed sender mailbox. Azure portal > App registrations > New registration > API permissions > Microsoft Graph > **Application** permission **Mail.Send** > **Grant admin consent**. Certificates & secrets > New client secret (copy the VALUE). | sender mailbox, Directory (tenant) ID, Application (client) ID, client secret |
| 3 Microsoft 365 SMTP | Microsoft 365 admin center > Users > mailbox > Mail > Manage email apps > **Authenticated SMTP** ON. Security defaults / MFA may block it; then use Graph. | sender, password (server smtp.office365.com:587 is pre-filled) |
| 4 Other SMTP | host, port (587 or 465), username, password from your provider | the same |
| 5 No mail | nothing | nothing |

The login (SMTP) or the app registration (Graph) is tested right away; if it fails you can re-enter the values or continue without mail. At the end a test mail goes to the contact address.

The values are stored in the **Supabase .env** file (see the table below), block `SMTP_*`, `SMTP_FROM_EMAIL`, `CONTACT_TO`, `MS_TENANT_ID`, `MS_CLIENT_ID`, `MS_CLIENT_SECRET`. Run `configure_mail.py` again to change them; you never need to edit the file by hand.

Mail is used for: password reset, signup confirmation, vulnerability alerts and digests, contact form and demo requests (they go to `CONTACT_TO`).

---

# Where things are

| What | Linux | Windows |
|---|---|---|
| Vulnerix app | `/opt/vulnerix/Vulnerix` | `C:\Vulnerix\Vulnerix` |
| Supabase (database, API, auth) | `/opt/vulnerix/supabase/docker` | `C:\Vulnerix\supabase\docker` |
| App settings (NVD key, admin email, URLs) | `/opt/vulnerix/Vulnerix/.env` | `C:\Vulnerix\Vulnerix\.env` |
| Supabase settings (keys, passwords, mail) | `/opt/vulnerix/supabase/docker/.env` | `C:\Vulnerix\supabase\docker\.env` |
| Logs | `/opt/vulnerix/Vulnerix/logs/` | `C:\Vulnerix\Vulnerix\logs\` |
| First download progress | `logs/initial_load.log` | `logs\initial_load.log` |

The two `.env` files hold passwords and keys. Do not share them and never commit them to git.

## Supabase Studio

Supabase Studio is a web page with full access to every table, protected by one shared password. The installer asks whether to keep it running (default: stopped).

- Start: in the Supabase folder run `docker compose start studio`, then open the API address (e.g. `http://<server>:8000`), user `supabase`, password `DASHBOARD_PASSWORD` from the Supabase `.env`.
- Stop again after use: `docker compose stop studio`.
- On an internet-facing server do not expose it: open it through an SSH tunnel (`ssh -L 8000:127.0.0.1:8000 user@server`, then `http://localhost:8000`).

---

# Scheduled jobs

| Job | When | What it does |
|---|---|---|
| Scheduler | every 5 minutes | sends due digest mails, re-matches tech stacks on the users' refresh schedule, applies the fetch times from Admin settings |
| NVD daily | once a day (default 20:30 IST) | downloads new and changed CVEs, refreshes the learned product names |
| CERT-In daily | once a day (default 19:30 IST) | downloads new CERT-In advisories |

**Change the NVD / CERT-In time in Admin > Settings**, not in cron / Task Scheduler. The scheduler rewrites those two entries every 5 minutes from the Admin settings, so hand edits come back. Times are IST; the scheduler converts them to this machine's time zone.

**Linux (cron, user root).** See: `sudo crontab -l`. Edit: `sudo crontab -e`. The installer adds:
```
*/5 * * * * cd /opt/vulnerix/Vulnerix && umask 077 && bash global_scheduler.sh >> logs/scheduler.log 2>&1
<min> <hour> * * * cd /opt/vulnerix/Vulnerix && umask 077 && .venv/bin/python daily_cert_extract.py >> logs/cert_daily.log 2>&1
<min> <hour> * * * cd /opt/vulnerix/Vulnerix && umask 077 && .venv/bin/python daily_nvd_extract.py >> logs/nvd_daily.log 2>&1
```

**Windows (Task Scheduler).** Open Task Scheduler > Task Scheduler Library > folder **Vulnerix**: `Scheduler`, `NVD daily`, `CERT-IN daily`. They run while the Windows user who installed is logged in (Docker Desktop needs that too). Each runs a small file in `C:\Vulnerix\Vulnerix\tools\` (`run_scheduler.cmd`, `run_nvd_daily.cmd`, `run_cert_daily.cmd`).

---

# Common changes

| I want to... | Do this |
|---|---|
| Add or change mail | run `configure_mail.py` (see Email) |
| Give another user the admin role | Admin panel > Role Management (the user signs up and confirms the email code first) |
| Change the server IP / web address / DNS name | see "Change the web address later" below |
| Change the NVD key | edit `NVD_API_KEY` in the app `.env` |
| Rebuild only the web app | Linux `sudo bash fe_build_deploy.sh`; Windows: run `.\install.ps1` again (it keeps your settings and rebuilds) |
| Re-deploy the edge functions | Linux `sudo bash deploy-functions.sh`, Windows `.\deploy-functions.ps1` |
| Load older CVE years | set `NVD_START_YEAR` in the app `.env`, then run Linux `sudo .venv/bin/python nvd_fetcher.py`, Windows `.venv\Scripts\python nvd_fetcher.py` |

---

# Change the web address later

If you skipped the address at install time (Enter = this machine on the network, `L` = localhost) or the server gets a new IP or a DNS name:

1. Run the installer again (Linux `sudo bash install.sh`, Windows `.\install.ps1`). All saved answers are offered as defaults; press Enter for them.
2. At question 3 type the new address, for example `http://192.168.1.20:8080` or `https://vulnerix.yourcompany.com`. Or pass it directly: `--site-url https://vulnerix.yourcompany.com`.
3. Behind a reverse proxy where the API has its own address, also pass `--api-url https://vulnerix.yourcompany.com/supabase-api`.

The installer updates `SITE_URL`, `API_EXTERNAL_URL`, `SUPABASE_PUBLIC_URL` and the allowed redirect address in the Supabase `.env`, restarts Supabase, and rebuilds the web app with the new API address (it is written into the web app when it is built, so editing `.env` alone is not enough). Users, data and keys are kept. Links in mails (password reset, alerts) use the new address from then on.

---

# Upgrade

Back up the database first:
- Linux: `docker exec supabase-db pg_dump -U postgres -d postgres -Fc > /root/vulnerix_before_upgrade.dump`
- Windows: `docker exec supabase-db pg_dump -U postgres -d postgres -Fc -f /tmp/before.dump ; docker cp supabase-db:/tmp/before.dump C:\Vulnerix\vulnerix_before_upgrade.dump`

## From an earlier v2.0.1 package

1. Unzip the new package over the existing `Vulnerix` folder (same path). Your `.env`, `.venv`, logs and the Supabase folder are not in the package, so they are kept.
   - Linux: `cd /opt/vulnerix && sudo unzip -o /path/to/Vulnerix-v3.0.0.zip`
   - Windows: `Expand-Archive C:\path\to\Vulnerix-v3.0.0.zip -DestinationPath C:\Vulnerix -Force`
2. Run the installer again. Saved answers are offered as defaults (press Enter).
3. What the installer does on such an upgrade:
   - removes files and edge functions that the new package no longer ships (for example the unused Splunk function);
   - applies only the new database migrations (finished ones are recorded in `vulnerix_schema_migrations` and skipped);
   - redeploys all edge functions and rebuilds the web app;
   - applies the signup rules: email code always required; signup closed while mail is off;
   - asks for the admin password only if the admin account does not exist yet (otherwise the account and its password are kept);
   - asks about Supabase Studio again.
4. Accounts created by an earlier package while mail was off were confirmed without a code. Review them in Admin > User Management and delete any you do not know.

## From v2.0

1. Unzip v2.0.1 over a copy of your Vulnerix folder (keep your `.env`). Note: v2.0 installs on Postgres 15 keep working; a fresh v2.0.1 install uses Postgres 17 (Supabase v0.7.2).
2. If your Supabase folder is not `../supabase/docker` next to the Vulnerix folder (v2.0 used `Supabase/docker`), tell the installer where it is: Linux `sudo SUPABASE_DOCKER_DIR=/path/to/Supabase/docker bash install.sh`, Windows `$env:SUPABASE_DOCKER_DIR="C:\path\to\Supabase\docker"` before `.\install.ps1`.
3. If you added a `db` port mapping to the Supabase `docker-compose.yml` by hand, remove it (the bundled `docker-compose.override.yml` publishes the database on `127.0.0.1:5433`).
4. Run the installer. It keeps your existing Supabase keys and `.env` values, applies the new database migrations (older ones are recognised as already applied) and redeploys the functions.
5. If your Supabase `.env` still has the public demo keys (`iss=supabase-demo`), the installer stops: those keys let anyone take over the database. Rotate them first.

---

# Security notes

Built in:
- New secrets on every install; the Supabase demo keys and example passwords are refused.
- The database port is published on `127.0.0.1` only. The connection pooler is off.
- Signup needs a 6-digit email code (valid 10 minutes). Without mail, signup is closed. Only the admin account, created by the installer, skips the code. The email address of an account can never be changed.
- Forgot password never tells whether an account exists. Account and role lookups are not open to the public.
- Contact form and demo request mails go only to `CONTACT_TO`. They are rebuilt on the server as plain text: HTML removed, links broken (`hxxps://example[.]com`), fixed subject, "sender is NOT verified" notice. Bots that fill a hidden field are dropped. Rate limited.
- "Mail Me" sends only the advisory ID; the server builds the mail from the database and sends it to the tech stack mail list. Nobody can set the recipients, subject or content of a mail.
- Links in website form records are broken when they are saved, so they are not clickable when viewed.
- Match results are written only by the CVE engine; users can read them, not change them.
- Alert mails link only to the official NVD and CERT-In pages.
- The web app page is never cached; build files are cached and a missing file returns 404.
- Supabase Studio is stopped unless you choose to keep it running.

For internet-facing servers:
- Put the web app and API behind HTTPS (reverse proxy) and pass only the API paths the app uses (`/auth/v1/`, `/rest/v1/`, `/functions/v1/`, `/storage/v1/`, `/realtime/v1/`); block `/pg/`, `/auth/v1/admin` and everything else.
- Open only 80/443 in the firewall. Note that Docker-published ports bypass `ufw`; use the `DOCKER-USER` chain to close 8000, 8443 and 8080 to the internet.
- SSH with keys only (no password login), and fail2ban.
- Microsoft 365: limit the app registration to the sender mailbox with an Exchange Application Access Policy.

---

# How matching works

- **CPE first.** NVD's CPE data (vendor:product + version ranges) is used where it exists.
- **CVEs without CPE.** Since April 2026 NVD adds CPE only to some CVEs. For the rest Vulnerix uses NVD's "Affected Products" block (data from the CVE's source), with the same version checks.
- **When both disagree**, the CVE source's own data wins (it is often the vendor); data from a third party loses to CPE.
- **Product names are learned automatically** from CVEs that have both kinds of data (for example `n8n-io / n8n` = `n8n:n8n`, `Splunk / Splunk Enterprise` = `splunk:splunk`). No manual alias list. Refreshed with every NVD download.
- **CERT-In** advisories are shown only when their CVEs are confirmed by NVD for your product and version.
- **Tech stack names:** use the NVD spelling (lower case, `_` for spaces), for example `php` / `php`, `grafana` / `grafana`, `fortinet` / `fortios`. Leading and trailing spaces are removed automatically.

---

# Troubleshooting

| Problem | Fix |
|---|---|
| "port ... already used" | another program uses it; stop it or pass `--web-port` / `--api-port` |
| First start: "supabase-db is unhealthy" | normal on the very first start; the installer waits and starts again |
| Login / signup hangs | on hosts with a company DNS search domain; the bundled compose override sets `dns_search: .` on Kong. Restart: `docker compose up -d kong` in the Supabase folder |
| No mail arrives | run `configure_mail.py` again; check spam; `docker logs supabase-edge-functions` |
| Advisories empty | first download still running (`logs/initial_load.log`), or the tech stack names do not match NVD spelling |
| Windows: "Cannot connect to PostgreSQL ... port 5433 refused" | The installer checks this itself and, if `127.0.0.1` is not reachable, publishes the database port on all interfaces (keep Windows Firewall on). If it still stops: make sure Docker Desktop is running, run `docker port supabase-db`, and check `netsh interface ipv4 show excludedportrange protocol=tcp` for port 5433 |
| Admin panel not visible | log in with `ADMIN_EMAIL`; if needed run `setup_db.py --admin-only` |
| Signup says "New accounts are not open yet" | mail is not set up; run `configure_mail.py` |
| Verification code expired | on the code page click "Send a new code" (codes are valid 10 minutes) |
| API returns HTTP 502 after restarting Supabase services | restart Kong: `docker restart supabase-kong` |
| Edge function errors on a small machine | give Docker at least 4 GB RAM |

---

# Architecture

```
NVD API ----> nvd_fetcher.py / daily_nvd_extract.py ---> nvd_cves (+ learned product names)
CERT-In ----> daily_cert_extract.py / cert_in_past_data_extract.py ---> cert_in_cves
                                                   |
Web app (React) --> tech_stack --> cve-engine (edge function) --> tech_stack_results --> Dashboard / Advisories
                                                   |
                   global_scheduler (cron / Task Scheduler) --> send-notifications --> mail (Graph or SMTP)
```

Project layout:
```
Vulnerix/
  install.py, install.sh, install.ps1   installer (Linux / Windows)
  configure_mail.py                     mail setup, any time
  check_install.py                      install check (PASS / WARN / FAIL)
  setup_db.py                           database migrations + admin step
  global_scheduler.sh / .ps1            5-minute scheduler (Linux / Windows)
  nvd_fetcher.py, daily_nvd_extract.py  NVD download (first / daily)
  cert_in_*.py, daily_cert_extract.py   CERT-In download
  deploy/docker-compose.override.yml    Vulnerix additions to the Supabase compose
  supabase/migrations/                  database schema
  supabase/functions/                   edge functions (cve-engine, send-email, send-auth-email, send-notifications, ai-remediation, delete-user)
  src/                                  web app (React)
  tools/                                installer helpers and Windows task files
```

# Uninstall

In the Supabase folder: `docker compose down` (add `-v` and delete `volumes/db/data` to remove all data). Remove the web app: `docker rm -f vulnerix-frontend`. Remove the scheduled jobs (`sudo crontab -e` on Linux, Task Scheduler folder "Vulnerix" on Windows). Then delete the folders.

# License

Copyright (C) 2026 Avotrix.

Vulnerix is free software: you can redistribute it and/or modify it under the terms of the [GNU Affero General Public License v3.0](LICENSE) as published by the Free Software Foundation.

In short: you may use, self-host, modify and share Vulnerix, including commercially. If you distribute it, or let others use a modified version over a network (for example as a hosted service), you must make the complete source of your version available under the same license.

Vulnerix is distributed in the hope that it will be useful, but WITHOUT ANY WARRANTY; without even the implied warranty of MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the license for details.
