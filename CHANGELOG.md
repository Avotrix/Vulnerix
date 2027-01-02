# Changelog

## v3.5.2 (January 2027)

Vulnerix v3.5.2 sorts advisories by severity.

- **Advisories:** the list is now sorted by severity: Critical, High, Medium, Low, then Info. Within a severity the newest come first. Before, the list was sorted by date only.
- **Fixed:** an account with more than 1,000 stored advisories saw only the newest 1,000 on the Dashboard and the Advisories page, so its counts can go up after the upgrade. Alert mails are unchanged.
- **Upgrading:** run the installer again as usual. There are no database changes.

## v3.5.1 (January 2027)

Vulnerix v3.5.1 corrects two labels for missing Windows and macOS updates.

- **Fixed:** a Windows 11 Enterprise or Education PC or a Windows Server 2025 that uses hotpatching could be labelled "Update available" or "Update overdue" although it was up to date, in a month with an extra (out-of-band) update. It is now "Can't tell".
- **Fixed:** a Mac could be labelled "Up to date" although it was not, when Apple published several CVEs of an older update late. This could happen on installs with little CVE history.
- **Database:** the migration `20270106000000_os_updates_fixes.sql` replaces two functions.

## v3.5.0 (January 2027)

Vulnerix v3.5.0 shows which Windows PCs and Macs are behind on system updates.

- **New: PCs behind on Windows and macOS updates.** Every Windows PC and Mac is labelled "Up to date", "Update available", "Update overdue" (a missed security update is 14 or more days old) or "Can't tell". The PC's page lists the CVEs that the missing updates fix, the Assets page has a filter, the dashboard counts overdue PCs, and the Excel report has four new columns. Details and limits: docs/assets.md.
- **Counts and mails do not change.** CVEs of missing system updates are not added to the vulnerability counts or the alert mails.
- **No new downloads, no new agent.** The latest builds come from Microsoft's and Apple's own entries in the daily NVD data.
- **Database:** the migration `20270105000000_os_updates.sql` adds two tables and functions, and reads the stored CVEs once. On a large database this can take a minute or more.
- **Fixed:** a link to a page of the Admin panel, such as "Open System Health" in the failed download mail, opened the admin overview instead. It now opens the right page, also after signing in.

## v3.4.1 (January 2027)

Vulnerix v3.4.1 recognises more products when it checks which ones no longer get security updates.

- **Before you upgrade:** more products get a support label, so accounts with alert mails may get one more mail that lists the newly recognised products that are out of support or close to it. Run the installer again as usual.
- **Dates from the makers' own pages** for products that endoflife.date does not have: Sophos Firewall, Seqrite Endpoint Security, Portainer, n8n, BookStack, Nginx Proxy Manager, Uptime Kuma and Dashy. The label links to the page. They are in `support_extra.json`; docs/operations.md explains how to add one.
- **More names are recognised.** About 190 products, for example Microsoft SharePoint, F5 BIG-IP, Samba, OpenVPN and Oracle Database, had dates but were not found. They are now found by vendor and product name, and also when the two were filled in the wrong way round.
- **Still "Support date unknown":** products whose maker publishes no dates. OpenSSH stays unknown on purpose, because Linux distributions keep patching the version they ship.
- **Database:** the migration `20270104000000_support_names.sql` replaces one function. Nothing new is downloaded.

## v3.4.0 (January 2027)

Vulnerix v3.4.0 tells admins when a CVE or CERT-In download fails, is incomplete or does not run.

- **Before you upgrade:** if a download is already failing on your server, all admins get a mail about it within minutes of its next run. Run the installer again as usual.
- **New: warning about failed downloads.** When the daily NVD or CERT-In download fails, is incomplete or does not run, admins see a warning on the Dashboard and in the Admin panel with the reason and the date of the last complete download. Every admin also gets a mail when the problem starts, and once a week while it lasts. The warning goes away after the next complete download.
- **Downloads check themselves.** The NVD download compares the CVEs of the last 30 days with NVD's own count and downloads the period again when some are missing. The CERT-In download compares what is stored with CERT-In's own list, so an advisory number that CERT-In skipped no longer stops the download, and missed advisories are loaded.
- **Fixed:** an advisory that could not be read from CERT-In was skipped for good when a later one was stored. A wrong or expired NVD key was treated as "no new CVEs"; it is now reported.
- **Mail:** nothing is sent while mail is not set up or while notifications are turned off in Admin > Settings. What to do about a warning: docs/operations.md, "When a download fails".
- **Database:** the migration `20270103000000_download_status.sql` only adds a table, functions and a trigger.

## v3.3.1 (January 2027)

Vulnerix v3.3.1 shows all advisories by default.

- **Advisories:** the page now opens with all your advisories. Before, it showed only those changed in the last 7 days. The time filter is still there to narrow the list. Alert mails are unchanged.
- **Upgrading:** run the installer again as usual. There are no database changes.

## v3.3.0 (January 2027)

Vulnerix v3.3.0 shows which products, operating systems and programs no longer get security updates, on the web pages and in the alert mails.

- **Before you upgrade:** the scheduler now contacts `endoflife.date` once a day, and accounts with alert mails may get one mail that lists every product already out of support (see below). Run the installer again as usual.
- **New: end-of-support labels.** Tech Stack shows "Support ended" or "Support ends in N days" (from 90 days ahead) next to a version, the dashboard lists these products, and the Assets pages label operating systems and, on Windows and macOS, programs. Products without data say "Support date unknown". CVE counts and results do not change.
- **Alert mails get a "No longer supported" section.** Each product is mentioned once when support ends within 90 days and once when it has ended. If there is nothing else to report, a short mail with only this section is sent on the account's normal schedule, also when "all clear" mails are off. The first mail after the upgrade can list several products.
- **New daily download.** The scheduler starts `support_dates.py`, which downloads one public file from `endoflife.date`. Nothing about your install is sent. Set `SUPPORT_DATES="off"` in `.env` to turn it off. The migration `20270102000000_support_dates.sql` only adds new tables and functions.
- **CERT-In around New Year:** in January and February the daily download also checks last year's advisory numbers. Before, an advisory published after 1 January with last year's number was missed.
- **Updated components:** the web app is built with Node.js 26, and its libraries, the Inter font and `python-dotenv` are updated.

## v3.2.2 (December 2026)

Vulnerix v3.2.2 shows which programs to update first, makes Linux results match what the distribution says is still open, adds Excel reports and sign-in alerts, and limits Assets and Clients to admins.

- **Before you upgrade:** Assets and Clients are now for admins only (see below). Asset scans of Ubuntu and Debian machines now contact `api.osv.dev`, and the scheduler downloads exploit data once a day. Sign-in alert mails are on by default once mail is set up. On plans with remote updates, Linux agents update themselves to 1.0.1.
- **Fewer false positives on Linux (Ubuntu, Debian).** Distributions often patch security issues without changing the upstream version, so NVD data alone could flag already-patched CVEs. Vulnerix now checks each CVE against the distribution's security data (through [OSV](https://osv.dev)) for the exact installed package version: CVEs fixed in that version are hidden, and CVEs the distribution does not list for the package are marked low confidence. Only package names, versions and the distribution release are sent to OSV. This removes the v3.2.0 known limitation for Ubuntu and Debian.
- **Earlier detection of new CVEs on Linux.** Many new CVEs have no NVD product data yet. For Linux packages, Vulnerix now uses the affected product and version data from the CVE record, compares it with the installed version, and then applies the distribution check. The installer adds the migration `20270101000000_asset_affected_cves.sql` for this.
- **Limitations:** Linux kernel packages are not checked for CVEs, as before. Other distributions (RHEL, Rocky, Alma, SUSE) use NVD data only.
- **Linux agent 1.0.1:** reports the source package of each dpkg and rpm package (for example `openssh-client` from `openssh`), which the distribution data is keyed by, and reads versions like `5.6.1+really5.4.5` as 5.4.5.
- **Bundled agents are signed.** The Linux and Mac agents in `download/` come with their Avotrix release signatures (`download/SIGNATURES`), and the installer publishes them signed. On plans with remote updates, installed agents now update themselves after a Vulnerix upgrade; before, they refused the unsigned bundled release. The installer now also publishes a bundled agent on a server that has older signed releases, and leaves the server alone only when it already has that version or a newer one.
- **Report downloads (Excel).** On **Assets**, **Download report** saves one workbook for the assets shown, with Summary, Assets, Software, Vulnerabilities (CVE IDs grouped per asset, program, version, vendor and product) and Vulnerability details (one row per CVE) sheets (issue #37). On an asset page, **Download vulnerabilities** (issue #39) and **Download software** (issue #40) save that asset's lists.
- **Profile: Instance ID.** The Profile page shows this server's Instance ID (the `VULNERIX_INSTALL_ID` the installer sets, the same value telemetry sends), read-only with a copy button. It comes from the server and cannot be changed in the web app.
- **Asset page:** the "incomplete results" box and the Linux backport note are removed; each program's scan reason says why it was or was not checked.
- **New: "Fix these first".** The dashboard and a new page list the programs to update first, ranked by real attacks instead of severity alone. CVEs in CISA's Known Exploited Vulnerabilities catalog (KEV) come first, then CVEs with a 10% or higher chance of being exploited in the next 30 days (EPSS by FIRST). Critical CVEs without an EPSS score yet are kept in the list. It covers your tech stack and, for accounts that can open Assets, all active assets, with one entry per program version.
- **Exploit labels.** The Advisories page and the asset pages show "Known exploited" and the exploit chance next to each CVE. Asset pages list known-exploited CVEs first.
- **New daily download.** The scheduler starts `threat_intel.py`, which downloads two public files from `cisa.gov` and `empiricalsecurity.com`, or from `raw.githubusercontent.com` if those fail. Nothing about your install is sent. Set `THREAT_INTEL="off"` in `.env` to turn it off.
- **Upgrading:** run the installer again. The migration `20261228000000_threat_intel.sql` only adds new tables and functions, about 50 MB with data.
- **Public demo (optional):** with `VITE_DEMO="true"` in `.env`, the landing and sign-in pages get a "Try Live Demo" button, and `/demo` opens the app without an account. It runs on sample data in the visitor's browser, is view only, and never contacts your server. Off by default. See docs/demo.md.
- **Sign-in alerts:** after every sign-in the account owner gets an email with the date and time, device, browser, approximate location and IP address. On by default once mail is set up; `LOGIN_ALERTS=false` turns it off. The location is looked up on your own server, no IP address is sent out. See docs/security.md.
- **One look for all mails:** every mail (codes, password reset, alerts, digests, advisories, contact form) now has the Vulnerix logo, "by Avotrix" and an Avotrix footer.
- **Security: Assets and Clients are now for admins only.** Before, every signed-in account could see and change the PCs and clients of the whole installation. If your accounts all belong to one team, you can open the section again, see docs/security.md.
- **Safer upgrades:** if some database objects belong to another database user, the installer now stops before it changes anything and shows how to fix it. Before, the update stopped halfway.
- **Login by emailed code (optional):** with `LOGIN_EMAIL_CODE=true` every login also needs a 6-digit code sent by email. Off by default. It needs a reverse proxy rule, see docs/security.md.
- **Tech Stack export:** a new Export button downloads your full tech stack as CSV or Excel, in the same columns as the upload template.
- **Alert mails:** advisories that are newly matched to your products now count as new, even if the CVE itself is older than 7 days. A failed "all clear" mail is tried again on the next run.
- **Works on phones and tablets:** the main menu (Dashboard, Advisories, Tech Stack, Assets, Clients, Contact) was missing on small screens. It now opens from a menu button at the top left. The Tech Stack list, which looked empty on a phone, and the other pages, dialogs and the admin panel now fit the screen.
- **Contact page:** it now shows the real Avotrix email, phone numbers and offices instead of placeholder text.
- **Version in the web app:** the version you are running is shown at the bottom of every page after you sign in.
- **Fixed: CVE matching stopped for some products, for example Apache Tomcat.** It happened when two CERT-In advisories listed the same CVE, or when one account had the same product under two organisations. The CVE is now saved once, with the newest advisory.

## v3.2.1 (December 2026)

Vulnerix v3.2.1 raises the Free plan to 25 assets and makes the Mac and Windows agents downloadable from a new server.

- **Free plan: 25 assets** (was 10), in total across all clients. Existing Free installs get the new limit after upgrading. Basic (50) and Advance (100) are unchanged.
- **Mac agent:** on a new server, **Add Asset > Mac** showed "Mac agent not published yet". The installer now puts the Mac agent on your server, so the download works right after an install or upgrade. Servers that already have signed Mac releases are left as they are.
- **Windows agent:** **Add Asset > Windows** showed "MSI not uploaded yet" on a new server. The installer now uploads the MSI, unless the server already has one.
- **Fixed: upgrading from v2.0 or older, or from a database set up without the installer, lost the CVE match results and stopped.** Those databases have no record of earlier changes, so the installer ran the old ones again. It now checks which changes are already in the database and skips them. If an earlier upgrade stopped this way, run the installer from this release: it continues where it stopped, and the next CVE matching run builds the match results again.
- **Upgrading from v3.0.x or earlier:** Python 3.10 or newer is required since v3.1.0. See [docs/upgrade.md](docs/upgrade.md).

## v3.2.0 (December 2026)

Vulnerix v3.2 adds the Linux agent.

- **Agents in this release:** Windows, macOS and Linux. Add Asset offers only these operating systems, and the server refuses enrollment from any other.
- **Linux agent 1.0.0:** add a Linux machine from **Assets > Add Asset > Linux**. The agent for 64-bit Intel/AMD (`amd64`) and ARM (`arm64`) machines and its install script are in `download/linux/`. It reports the packages installed with dpkg, rpm or pacman, and snap and flatpak packages.
- **Installing the Linux agent:** the installer puts the Linux agent on your server, so the command in **Add Asset > Linux** works right after an install or upgrade.
- **Linux package names matched to NVD:** 99 reviewed mappings from Debian and Ubuntu package names to NVD products, for example `libssl3t64` to OpenSSL, `libc6` to glibc and `libcurl4t64` to curl. They are added by the migration `20261224000000_linux_package_aliases.sql` and can be changed by an admin like any other software alias.
- **Known limitation:** Linux distributions fix security issues without changing the upstream version (for example OpenSSL `3.0.13-0ubuntu3.18` on Ubuntu 24.04). NVD only knows upstream versions, so a Linux asset can list CVEs that the distribution has already patched. Check the distribution's security tracker before acting on a Linux result.
- **Agent installers:** the latest version of each supported agent is in the `download/` folder, with checksums in `download/SHA256SUMS`.
- **Upgrading from v3.0.x or earlier:** Python 3.10 or newer is required since v3.1.0. See [docs/upgrade.md](docs/upgrade.md).

## v3.1.0 (December 2026)

Vulnerix v3.1 adds the macOS agent, fixes CVE matching and asset scanning, and gives the telemetry setting a plain, documented name.

- **Agents in this release:** Windows and macOS. Add Asset offers only these operating systems, and the server refuses enrollment from any other.
- **macOS agent:** add a Mac from **Assets > Add Asset > Mac**. The agent, its install and uninstall scripts and a script for Jamf or another MDM are in `download/mac/`.
- **Agent installers:** the latest version of each supported agent is in the `download/` folder, with checksums in `download/SHA256SUMS`.

- **Fixed: missed vulnerabilities for pre-release versions.** A version such as `8.1.2-beta` or `8.1.2rc1` is now treated as coming before `8.1.2`, so CVEs fixed in `8.1.2` are reported for it. Before, it was treated as equal to `8.1.2` and the CVE was missed.
- **Fixed: missed vulnerabilities for letter versions.** OpenSSL-style versions such as `1.1.1w` are now ordered correctly (`1.1.1 < 1.1.1w < 1.1.1x < 1.1.2`). Before, `1.1.1w` and `1.1.1x` were treated as equal, so a CVE fixed in `1.1.1x` was missed for `1.1.1w`.
- **Fixed: false matches for versions written with a "v".** `v2.0` is now read as `2.0`. Before, it was read as `0` and matched old CVEs.
- These fixes apply to both tech stack matching (`cve-engine`) and asset matching (`asset-cve-match`). Run the installer again, or `deploy-functions.sh` / `deploy-functions.ps1`, to deploy them, then refresh matches.
- The version and CPE matching code is now in `matching.ts` in each of the two edge function folders, with tests in `tests/matching.test.ts`.

- **Fixed: most Chrome and Firefox CVEs were missed.** Ranges written the way Google writes them (`version` equal to `lessThan`) were read as empty and matched nothing. Vendor entries that list only fixed versions, as Mozilla's do, overrode correct NVD matches. Products with more than 1,000 CVEs lost the rest. All three are fixed for tech stacks and assets. After upgrading, the next scan may show many new Chrome and Firefox matches and alerts.
- **Fixed: asset programs stayed "Not checked".** The CPE lookup job (`cpe_worker.py`) was never started. The scheduler now starts it every 5 minutes. It makes at most about 40 NVD CPE API calls per 30 seconds, and none while the daily NVD sync is running.
- **Better asset matching for build names.** Words after the version, such as `Q16-HDRI` or `x64 en-US`, are now ignored, so names like `ImageMagick 7.1.2-10 Q16-HDRI (64-bit)` match. Cached "needs review" and "not found" lookups are retried now instead of in 30 days. Manual mappings are kept.
- **0 CVEs no longer looks safe while lookups are pending.** The asset page warns when programs are still queued or need an admin to confirm the match.
- **NVD downloads no longer lose data silently.** `nvd_fetcher.py` retries timeouts, dropped connections and 429/5xx errors. If a download still can't finish, it records the missing window and exits with code 2 and an `INCOMPLETE` message.
- **Fixed: asset pages showed a 404 after a refresh.** The browser tab now shows the Vulnerix icon, and the "Page not found" page links back to the dashboard.
- **Telemetry is now documented and clearly named.** The daily usage ping's setting is renamed from `CACHE_ENDPOINT` (base64-encoded) to `TELEMETRY_URL` (plain text), and the README lists exactly what is sent. Turning it off (`TELEMETRY_URL=""`) is now kept when the installer is re-run; before, re-running the installer turned it back on. Existing installs that turned it off with an empty `CACHE_ENDPOINT` stay off.
- **Python 3.10 or newer is now required** (was 3.8). Current versions of the Python packages Vulnerix uses no longer support 3.8 and 3.9. The installer stops with a clear message on older Python, and on upgrade it rebuilds a `.venv` that was made with an older Python.
- The web app is now built with Node.js 24 LTS (was Node 18, which is end-of-life). The built web app is the same.

## v3.0.0 (December 2026)

Vulnerix v3 adds asset management. Install a small agent on your machines to see their software, hardware and network details and match them against NVD and CERT-In vulnerabilities.

- **Agents in this release:** Windows. Add Asset offers only these operating systems, and the server refuses enrollment from any other.
- **Assets and clients:** machines are grouped by client. The Assets page lists every machine with its software count, vulnerabilities, agent version and last check-in.
- **Plans:** one plan per account. Free allows up to 10 assets in total across all clients, Basic 50 and Advance 100. Upgrades are requested from the Pricing page ("Contact us about a plan") and granted by Avotrix support (support@avotrix.com). The request is sent from the signed-in user's email to a fixed support address.
- **Agent installers:** the latest version of each supported agent is in the `download/` folder, with checksums in `download/SHA256SUMS`.


## v2.0.1 (December 2026)

Fix release. Goal: a fresh install from this package works on the first try, on Linux and Windows, without the problems found when v2.0 was installed from GitHub. Same features as v2.0, plus better CVE matching. Gap-by-gap list: [docs/V2.0.1_GAP_COVERAGE.md](docs/V2.0.1_GAP_COVERAGE.md).

### Install
- New one-step installer for Linux and Windows: `install.sh` / `install.ps1` (both run `install.py`). Downloads Supabase self-hosted at a pinned tag (`self-hosted/v0.7.2`, Kong), creates new secrets, starts everything, creates tables, deploys functions, builds the web app, schedules the jobs, starts the first CVE download.
- All questions come first (ports, web address with Enter / L = localhost options, admin email, NVD key, first CVE year with size and time estimate, mail); then the install runs on its own.
- Every answer is validated on the spot (numbers, http(s) addresses, emails, year range, free ports); the NVD key is checked with NVD and mail logins / the Microsoft app registration are tested before the install starts.
- Ports in use: the web app and API ports are asked with a free port suggested (Enter accepts it); a port used by another program, or reserved by Windows, is refused with the next free one shown. The API HTTPS port (8443) and the local database port (5433) are picked automatically when taken. Ports already used by this install are kept on re-runs.
- Older installs: an incomplete or different-version Supabase folder next to Vulnerix is stopped and renamed to `supabase.old-<date>` (never deleted) and a fresh copy is downloaded. If it holds a database, you choose: keep it and upgrade (Enter) or move it aside and start fresh. `supabase-*` containers from another folder, whose names would clash, are removed after you agree; their data on disk is kept.
- The installer refuses the public Supabase demo keys and stops with a clear message on real errors. Re-running is safe.
- The installer checks that the database port is reachable before creating tables. On Windows, where Docker Desktop may not forward a 127.0.0.1-only port, it publishes the port on all interfaces as a fallback (Windows Firewall keeps outside access blocked); otherwise it stops with a clear message.
- Fixed: Supabase's `.env` sets `COMPOSE_FILE=docker-compose.yml`, which made Docker Compose ignore `docker-compose.override.yml` (database port not published, pooler started, mail hook not applied). The installer now disables that line and always passes both compose files explicitly.
- NVD key: the installer asks until NVD accepts the key (no way to continue without it). The key is shown while typing, an example with hyphens is displayed, a 32-character key without hyphens is fixed automatically, and each failure says why (wrong format, rejected by NVD, not active yet, revoked, rate limit, network problem).
- The Auth mail hook is controlled by `GOTRUE_HOOK_SEND_EMAIL_ENABLED` (false by default; `configure_mail.py` sets it to true for Microsoft Graph) instead of an empty-string expression.
- All inputs (NVD key, SMTP password, Microsoft client secret) are visible while typing, with a "paste with a right-click" hint. Mail checks explain the cause: wrong App Password, SMTP AUTH off, server name not found, wrong port / TLS mode, blocked outgoing port, and Microsoft errors (unknown tenant or client ID, wrong or expired secret, Conditional Access).
- First admin: the installer creates the ADMIN_EMAIL account and gives it the admin role (migration 20261209000000_auto_admin.sql also grants it while no admin exists).
- `deploy/docker-compose.override.yml`: Vulnerix additions to the official Supabase compose (database on 127.0.0.1 only, pooler off, Kong DNS fix, function and mail variables, auth mail hook). The official compose file is not edited.
- `configure_mail.py`: set up or change mail any time (Gmail, Microsoft 365 Graph, Microsoft 365 SMTP, other SMTP, off) and send a test mail.
- `check_install.py`: PASS / WARN / FAIL check of the whole install, no secrets printed.
- `setup_db.py`: runs every migration in order, records what was applied (`vulnerix_schema_migrations`), re-run safe, `--dry-run`, `--admin-only` (first admin from `ADMIN_EMAIL`).
- Windows scheduling: `global_scheduler.ps1` + Task Scheduler folder "Vulnerix".
- `deploy-functions.sh` / `.ps1` deploy every function folder; Linux script no longer needs `chmod`.
- New `.dockerignore`: `.env`, logs and the Python environment no longer enter the frontend build.
- Repo cleanup: removed an unused dev-only build plugin and the `bun.lockb` lock file (builds use npm), Supabase CLI local state (`supabase/.branches/`, `supabase/.temp/`, now in .gitignore) and the empty root `config.toml`; fixed broken characters in `global_scheduler.sh` and `supabase/config.toml`.
- README rewritten: one install path, prerequisites, ports, file locations, cron / Task Scheduler, mail, upgrade, troubleshooting.

### Security
- Admin account created by the installer (email and password asked at install; email required). It is the only account created without an email code.
- Signup needs a 6-digit email code (valid 10 minutes). Without mail, signup is closed. `configure_mail.py` opens signup when mail works and closes it when mail is turned off.
- Signup and password-reset mails go through the `send-auth-email` function for both Microsoft Graph and SMTP. Signup mail carries only the code; reset mail only the link.
- Contact form and demo request mails: only to `CONTACT_TO`, rebuilt on the server as plain text with links broken, fixed subject, "sender is NOT verified" notice, hidden honeypot field, rate limits.
- "Mail Me" built on the server from the database (the browser sends only the advisory ID). Nobody can set recipients, subject or content.
- New migration `20261211000000_security.sql`: match results are read-only for users; account email cannot be changed; links in website form records are broken on save; `check_user_exists` and `has_role` are not open to the public.
- Forgot password no longer tells whether an account exists.
- Alert mails link only to the official NVD and CERT-In pages.
- Web app: page never cached, build files cached, missing files return 404, gzip.
- Supabase Studio: the installer asks whether to keep it running (default stopped).
- `delete-user` (Settings > Delete account) also removes the user's AI key settings and sent-mail history.
- Kong is restarted after functions or auth are recreated (avoids HTTP 502).
- Upgrades: files and functions no longer shipped are removed (the unused Splunk function and hook).

### Database
- `20261013_vulnerix_session_changes.sql` rewritten: idempotent, plain SQL (the v2.0 file failed on every fresh install).
- New `20261207000000_v2_0_1.sql`: columns the app used but no migration created (admin_audit_logs, user_settings, sent_notifications), `admin_clear_sent_notifications`, NVD indexes and trigger, tech stack trim + update-cleanup triggers, CPE-less matching objects, and the security lock-down below.
- New `20261208000000_name_mapping.sql`: automatic vendor/product name mapping.
- Fixed `get_ai_key_meta` ("column reference provider is ambiguous"; Settings page could not show the saved AI key).

### CVE matching
- CVEs without CPE (most new CVEs since NVD's April 2026 policy) are matched from NVD's "Affected Products" block with the same version checks.
- When CPE and the CVE source's data disagree, the CVE source wins; third-party data loses to CPE. Fixes wrong results from inverted NVD CPE ranges (e.g. several Grafana CVEs).
- Text version ranges (`>= 2.0, < 2.9`) and wildcard ranges (`7.2.*`) are parsed.
- Product names learned automatically from the data (`n8n-io/n8n` = `n8n:n8n`, `Splunk Enterprise` = `splunk:splunk`, `Grafana OSS` = `grafana:grafana`); no manual alias list.
- CERT-In advisories are shown only when their CVEs are confirmed by NVD for the product and version (no more matches like "php" inside "MongoDB PHP Driver").
- Stale results are removed: editing or deleting a tech stack row removes its old results at once; full refresh removes results that no longer match.
- Leading/trailing spaces in vendor, product and version are removed automatically.

### Security
- `app_secrets` (AI key encryption key) no longer readable by the public key; RLS on.
- `get_ai_key_full` (returns decrypted AI keys) and `log_system_event`: service role only.
- CVE tables read-only for app users; cache / watermark tables service-role only.
- `send-email` is no longer an open relay: contact / demo mails only go to `CONTACT_TO`; logged-in users can only use "Mail Me", built on the server (see Security).
- No hardcoded site URL or old preview origins; links and CORS use `SITE_URL`.
- NVD scripts no longer print part of the API key; logs are written with private permissions.

### Mail
- Password reset / signup mail through Microsoft Graph when `MS_*` is set (new `send-auth-email` function via the Supabase Auth Send Email hook), else SMTP.
- `send-email` and `send-notifications` use Graph or SMTP; if Graph fails and SMTP is set, SMTP is tried; failures appear in System Logs.

### Scripts
- Schedulers find their own folder and read the API address from `.env`; IST fetch times are converted to the host time zone (UTC hosts were 5:30 h off).
- `daily_cert_extract.py`: `--help`, `--dry-run`, `--lookahead`; year no longer hardcoded to 2026.
- `cert_in_past_data_extract.py --limit` stops listing early (was 10-25 min for any limit); default end year = current year.

## v2.0.0
AI remediation (bring your own key), incremental matching, notification controls, system logs. See the v2.0 release notes on GitHub.
