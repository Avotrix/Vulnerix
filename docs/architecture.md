# Architecture

[Back to README](../README.md)

## Architecture

```
NVD API ----> nvd_fetcher.py / daily_nvd_extract.py ---> nvd_cves (+ learned product names)
CISA KEV, EPSS -> threat_intel.py ---> cve_threat_intel --> "Fix these first" and exploit labels
endoflife.date --> support_dates.py --> support_* tables --> end-of-support labels and mail section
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
  threat_intel.py                       known-exploited CVEs (KEV) and exploit chances (EPSS)
  support_dates.py                      end-of-support dates (endoflife.date)
  cert_in_*.py, daily_cert_extract.py   CERT-In download
  download_status.py                    records how each daily download ended, for the admin warning
  deploy/docker-compose.override.yml    Vulnerix additions to the Supabase compose
  supabase/migrations/                  database schema
  supabase/functions/                   edge functions (cve-engine, send-email, send-auth-email, send-notifications, ai-remediation, delete-user)
  src/                                  web app (React)
  tools/                                installer helpers and Windows task files
```
