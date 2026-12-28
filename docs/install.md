# Install Vulnerix

[Back to README](../README.md)

## Install

One installer for Linux and Windows. It asks all its questions at the start (more only if you set up mail now) and then does everything else on its own.

**You run 3 things:** unzip, start the installer, log in with the admin account it created. Nothing else is manual.

### Before you start

| You need | Linux server | Windows PC |
|---|---|---|
| Operating system | Ubuntu 22.04+ or Debian 12+ | Windows 10 / 11 |
| Docker | Docker Engine + Compose plugin | Docker Desktop (running) |
| Git | `apt install git` | Git for Windows |
| Python 3.10+ | `apt install python3 python3-venv` | python.org installer, tick "Add python.exe to PATH" |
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

### Linux

```bash
sudo mkdir -p /opt/vulnerix && cd /opt/vulnerix
sudo unzip /path/to/Vulnerix-v3.2.0.zip       # creates /opt/vulnerix/Vulnerix
cd Vulnerix
sudo bash install.sh
```

### Windows (PowerShell)

Start Docker Desktop first and wait until it shows "Engine running". Then in PowerShell:

```powershell
mkdir C:\Vulnerix ; cd C:\Vulnerix
Expand-Archive C:\path\to\Vulnerix-v3.2.0.zip -DestinationPath C:\Vulnerix   # creates C:\Vulnerix\Vulnerix
cd C:\Vulnerix\Vulnerix
powershell -ExecutionPolicy Bypass -File .\install.ps1
```

### What the installer asks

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

### Mail questions (only if you answered Yes to question 7)

| # | Question | Press Enter for |
|---|---|---|
| 8 | Which mail service: 1 Gmail, 2 Microsoft 365 Graph, 3 Microsoft 365 SMTP, 4 other SMTP, 5 no mail | 5 (no mail) |
| 9 | Sender email address | - |
| 10 | Where contact-form / demo-request mails go | the sender address |
| 11 | Sender name shown in mails | Vulnerix |
| 12+ | Gmail / SMTP: host, port, username, password. Graph: tenant ID, client ID, client secret | host and port are pre-filled for Gmail and Microsoft 365 |

Before the mail questions the installer shows what to prepare for the chosen service (see Email below). The login is tested right away.

With mail set up, signup is open and every new user must enter the 6-digit code from the verification mail (valid 10 minutes).

### What the installer does (after the questions)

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

### After the install

1. Open the web address and log in with the admin email and the password you entered in the installer.
2. Go to **Tech Stack** and add your products, for example vendor `fortinet`, product `fortios`, version `7.2.8`.
3. Check the install any time:
   - Linux: `sudo .venv/bin/python check_install.py`
   - Windows: `.venv\Scripts\python check_install.py`

**Signup rules.** Without mail, signup is closed: only the admin account works and no alert or password-reset mail is sent. After `configure_mail.py` sets up mail, signup opens and every new user confirms a 6-digit email code. Nobody, including the admin, can create an account that skips the code.

## Email (now or later)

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

## Where things are

| What | Linux | Windows |
|---|---|---|
| Vulnerix app | `/opt/vulnerix/Vulnerix` | `C:\Vulnerix\Vulnerix` |
| Supabase (database, API, auth) | `/opt/vulnerix/supabase/docker` | `C:\Vulnerix\supabase\docker` |
| App settings (NVD key, admin email, URLs) | `/opt/vulnerix/Vulnerix/.env` | `C:\Vulnerix\Vulnerix\.env` |
| Supabase settings (keys, passwords, mail) | `/opt/vulnerix/supabase/docker/.env` | `C:\Vulnerix\supabase\docker\.env` |
| Logs | `/opt/vulnerix/Vulnerix/logs/` | `C:\Vulnerix\Vulnerix\logs\` |
| First download progress | `logs/initial_load.log` | `logs\initial_load.log` |

The two `.env` files hold passwords and keys. Do not share them and never commit them to git.

### Supabase Studio

Supabase Studio is a web page with full access to every table, protected by one shared password. The installer asks whether to keep it running (default: stopped).

- Start: in the Supabase folder run `docker compose start studio`, then open the API address (e.g. `http://<server>:8000`), user `supabase`, password `DASHBOARD_PASSWORD` from the Supabase `.env`.
- Stop again after use: `docker compose stop studio`.
- On an internet-facing server do not expose it: open it through an SSH tunnel (`ssh -L 8000:127.0.0.1:8000 user@server`, then `http://localhost:8000`).
