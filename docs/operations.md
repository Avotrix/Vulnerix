# Run and maintain Vulnerix

[Back to README](../README.md)

## Scheduled jobs

| Job | When | What it does |
|---|---|---|
| Scheduler | every 5 minutes | sends due digest mails, re-matches tech stacks on the users' refresh schedule, applies the fetch times from Admin settings, starts the exploit data download when it is due |
| NVD daily | once a day (default 20:30 IST) | downloads new and changed CVEs, refreshes the learned product names |
| Exploit data (`threat_intel.py`) | once a day, started by the scheduler; retried hourly after a failure | downloads known-exploited CVEs (CISA KEV) and exploit chances (EPSS) for "Fix these first". Log: `logs/threat_intel.log` |
| End-of-support dates (`support_dates.py`) | once a day, started by the scheduler; retried hourly after a failure | downloads from `endoflife.date` until when products get security updates. Turn it off with `SUPPORT_DATES="off"` in `.env`. Log: `logs/support_dates.log` |
| CERT-In daily | once a day (default 19:30 IST) | downloads new CERT-In advisories |

Both CVE downloads check their own result. NVD: the CVEs published in the last 30 days are counted against NVD's own count, and the period is downloaded again when some are missing. CERT-In: the newest numbers on CERT-In's list must all be stored.

### When a download fails

If a run fails, stays incomplete, or does not happen (about two runs missed), admins see a warning on the Dashboard and in the Admin panel, and every admin gets a mail: once when it starts, then once a week while it lasts. The warning goes away after the next complete download. No mail is sent while mail is not set up or while notifications are turned off in Admin > Settings. A source that is turned off there is not watched.

1. Read the reason in **Admin > System Health**, and the end of `logs/nvd_daily.log` or `logs/cert_daily.log`.
2. "Could not be reached" or "HTTP 5xx": usually an outage at NVD or CERT-In. The next run picks up what was missed.
3. "Check NVD_API_KEY": put a valid key in `.env`.
4. "Has not run": check that the server is on at that time and that the jobs exist (`sudo crontab -l`, or Task Scheduler > Vulnerix).
5. To try again at once: Linux `sudo .venv/bin/python daily_nvd_extract.py` or `daily_cert_extract.py`, Windows `.venv\Scripts\python daily_nvd_extract.py` or `daily_cert_extract.py`.

**Change the NVD / CERT-In time in Admin > Settings**, not in cron / Task Scheduler. The scheduler rewrites those two entries every 5 minutes from the Admin settings, so hand edits come back. Times are IST; the scheduler converts them to this machine's time zone.

**Linux (cron, user root).** See: `sudo crontab -l`. Edit: `sudo crontab -e`. The installer adds:
```
*/5 * * * * cd /opt/vulnerix/Vulnerix && umask 077 && bash global_scheduler.sh >> logs/scheduler.log 2>&1
<min> <hour> * * * cd /opt/vulnerix/Vulnerix && umask 077 && .venv/bin/python daily_cert_extract.py >> logs/cert_daily.log 2>&1
<min> <hour> * * * cd /opt/vulnerix/Vulnerix && umask 077 && .venv/bin/python daily_nvd_extract.py >> logs/nvd_daily.log 2>&1
```

**Windows (Task Scheduler).** Open Task Scheduler > Task Scheduler Library > folder **Vulnerix**: `Scheduler`, `NVD daily`, `CERT-IN daily`. They run while the Windows user who installed is logged in (Docker Desktop needs that too). Each runs a small file in `C:\Vulnerix\Vulnerix\tools\` (`run_scheduler.cmd`, `run_nvd_daily.cmd`, `run_cert_daily.cmd`).

## Common changes

| I want to... | Do this |
|---|---|
| Add or change mail | run `configure_mail.py` (see Email) |
| Give another user the admin role | Admin panel > Role Management (the user signs up and confirms the email code first) |
| Change the server IP / web address / DNS name | see "Change the web address later" below |
| Change the NVD key | edit `NVD_API_KEY` in the app `.env` |
| Rebuild only the web app | Linux `sudo bash fe_build_deploy.sh`; Windows: run `.\install.ps1` again (it keeps your settings and rebuilds) |
| Re-deploy the edge functions | Linux `sudo bash deploy-functions.sh`, Windows `.\deploy-functions.ps1` |
| Update the exploit data now | Linux `sudo .venv/bin/python threat_intel.py --force`, Windows `.venv\Scripts\python threat_intel.py --force` |
| Update the end-of-support dates now | Linux `sudo .venv/bin/python support_dates.py --force`, Windows `.venv\Scripts\python support_dates.py --force` |
| Add an end-of-support date that endoflife.date does not have | add it to `support_extra.json`, with a link to the maker's page, and run the command above. An upgrade replaces the file, so please also open an issue or pull request |
| Turn the exploit data download off | set `THREAT_INTEL="off"` in the app `.env` |
| Load older CVE years | set `NVD_START_YEAR` in the app `.env`, then run Linux `sudo .venv/bin/python nvd_fetcher.py`, Windows `.venv\Scripts\python nvd_fetcher.py` |

## Change the web address later

If you skipped the address at install time (Enter = this machine on the network, `L` = localhost) or the server gets a new IP or a DNS name:

1. Run the installer again (Linux `sudo bash install.sh`, Windows `.\install.ps1`). All saved answers are offered as defaults; press Enter for them.
2. At question 3 type the new address, for example `http://192.168.1.20:8080` or `https://vulnerix.yourcompany.com`. Or pass it directly: `--site-url https://vulnerix.yourcompany.com`.
3. Behind a reverse proxy where the API has its own address, also pass `--api-url https://vulnerix.yourcompany.com/supabase-api`.

The installer updates `SITE_URL`, `API_EXTERNAL_URL`, `SUPABASE_PUBLIC_URL` and the allowed redirect address in the Supabase `.env`, restarts Supabase, and rebuilds the web app with the new API address (it is written into the web app when it is built, so editing `.env` alone is not enough). Users, data and keys are kept. Links in mails (password reset, alerts) use the new address from then on.

## Uninstall

In the Supabase folder: `docker compose down` (add `-v` and delete `volumes/db/data` to remove all data). Remove the web app: `docker rm -f vulnerix-frontend`. Remove the scheduled jobs (`sudo crontab -e` on Linux, Task Scheduler folder "Vulnerix" on Windows). Then delete the folders.
