<p align="center">
  <img width="700" height="259" alt="Untitled design (36)" src="https://github.com/user-attachments/assets/e6b414d0-b73f-45f0-b40c-54922559d0f9" />
</p>


# What is Vulnerix?

Vulnerix is an Opensource Vulnerability intelligence and reporting platform that matches your tech stack against CVE's of NVD and CERT-IN advisories and surfaces actionable security insights.


Open source gave us the foundation. This is our way of giving back — built for Indian MSMEs. 🙏 India First 🇮🇳
* 🔍 Maps your tech stack against NVD & CERT-IN advisories
* 📊 Real-time dashboard + alerts for MSMEs & MSSPs
* 💡 Free. Open Source. Community-driven.


# why we build it?

It started with a client conversation.
One of our long-standing clients — a cloud-first organization running their entire operations on SaaS and cloud applications — came to us with a simple ask:

> "We're on your SIEM & SOC. We're trying to stay ISO 27001 compliant and meet SEBI & RBI guidelines, yet we're not willing to stack another VA scanner on top of our existing spend just to get a timely heads-up on CVEs. There has to be a smarter way. Can you think of something for us?"

They weren't asking for a complex enterprise scanner — they just didn't want yet another tool. They wanted something simple, timely, and relevant to their stack.
We looked around. Nothing quite fit.
So we built it ourselves.

# What's New in v2.0.1

Fix release: a fresh install works on the first try on Linux and Windows. Same features as v2.0, plus better CVE matching.

## One-step installer
* One installer for Linux and Windows. It asks its questions at the start, then installs everything else on its own.
* Checks every answer and the ports before it starts.

## Safer signup and mail
* Signup needs a 6-digit email code. Without mail set up, signup is closed.
* Password reset and signup mails go through one mail function (Microsoft 365 Graph or SMTP).
* Contact form and demo request mails go only to the address you set up for them.
* "Mail Me" builds the mail on the server from the database, so its recipients and content cannot be changed from the browser.

## Smarter CVE matching
* CVEs without CPE data are matched from NVD's "Affected Products" block, with the same version checks.
* Product names are learned automatically (for example `n8n-io / n8n` = `n8n:n8n`).
* CERT-In advisories are shown only when NVD confirms their CVEs for your product and version.
* Stale results are removed when a tech stack entry changes.

## Scheduling
* Windows Task Scheduler support.
* Fetch times set in Admin settings are converted to the server's time zone automatically.

Full list: [CHANGELOG.md](CHANGELOG.md).

## What's New in v2.0.0

This release adds AI-powered remediation, smarter matching, and finer control over alerts.

### AI Remediation (Bring Your Own AI Key)
* Every advisory can generate an AI-written fix on demand â€” shown right inside the advisory tile.
* Three clear sections: **Why it is vulnerable**, **Impact**, and **Fix** (short, actionable steps).
* Works with your own provider key â€” **Groq** and **OpenRouter** supported. Keys are stored **encrypted** server-side and never exposed to the browser (one key per provider, switchable from Settings).
* Smart fix handling: if a fixed version exists, it shows the exact upgrade path (e.g. "you are on 7.2.8, upgrade to 7.2.11"); if there is no fix yet, it shows the "vulnerable up to and including" version and safe interim guidance (vendor advisory, backup, test in staging).
* Responses are cached per CVE + version + provider, so repeat views are instant.

### Smarter, Lighter CVE Matching Engine
* **Incremental matching**: scheduled runs match only newly added/updated CVEs (watermark-based) instead of rescanning the whole database every time â€” much faster and lighter on resources.
* **Instant match on tech-stack change**: adding, editing, or uploading a tech stack immediately matches that entry against the full CVE database (no waiting for the next cycle).
* Indexed NVD matching for fast lookups even as the CVE database grows.

### Notification Controls
* **All-clear email toggle**: customers can now turn off the daily "reassurance" email and receive emails **only** when there are matching CVEs â€” still respecting their chosen schedule (immediate / daily / weekly) and severity thresholds.
* Severity-based filtering and per-schedule digests (immediate, daily, weekly).

### Dual-Source Intelligence
* Continuous matching against both the **National Vulnerability Database (NVD)** and **CERT-In** advisories.

### Admin & Observability
* **System Logs** in the admin Audit view: daily NVD and CERT-In run results (with previous/new run status), plus mail, refresh, and AI errors â€” all shown in readable IST timestamps.
* System Health panel for database, auth, edge functions, and RLS status.

### Dashboard & Advisories
* Dashboard shows live risk level and recent activity.
* Advisories page defaults to the **last 7 days** for focus, with full history available on demand.

---

# Demo


https://github.com/user-attachments/assets/2ebc7bae-6002-4256-91c9-f12d3b05a498


## Architecture

```
NVD API ──► daily_nvd_extract.py ──► nvd_cves (+ learned product names)
CERT-In ──► daily_cert_extract.py ──► cert_in_cves
                                          │
Web app (React) ──► tech_stack ──► cve-engine (edge function) ──► tech_stack_results ──► Dashboard / Advisories
                                          │
              global_scheduler (cron / Task Scheduler) ──► send-notifications ──► mail (Microsoft 365 Graph or SMTP)
```

## Prerequisites

| | Linux | Windows |
|---|---|---|
| Docker | Docker Engine + Compose plugin | Docker Desktop (must be running) |
| Python | 3.8+ (`python3`, `python3-venv`) | 3.8+ from python.org (tick "Add to PATH") |
| Git | `git` | Git for Windows |
| RAM / disk | 4 GB RAM, 20 GB free disk | same |
| **NVD API key** | required, free from [NVD](https://nvd.nist.gov/developers/request-an-api-key) | required |

## Quick Start

Download `Vulnerix-v2.0.1.zip` from the Releases page.

### Linux

```bash
sudo mkdir -p /opt/vulnerix && cd /opt/vulnerix
sudo unzip /path/to/Vulnerix-v2.0.1.zip
cd Vulnerix
sudo bash install.sh
```

### Windows

1. Start Docker Desktop and wait until it shows "Engine running".
2. Unzip the zip to `C:\Vulnerix`.
3. In PowerShell:

```powershell
cd C:\Vulnerix\Vulnerix
powershell -ExecutionPolicy Bypass -File .\install.ps1
```

### What the installer asks

Answer the questions it shows: ports, web address, admin email and password, NVD key, how many years of CVEs to load, and whether to set up mail now (you can skip mail and set it up later with `configure_mail.py`). After the last answer it runs on its own, about 10-20 minutes.

When it finishes, open the web address it prints and log in with the admin account.

### After install

1. Go to **Tech Stack** and add an entry, for example vendor `fortinet`, product `fortios`, version `7.2.8`.
2. The first CVE download runs in the background (15-45 minutes). Matches appear when it finishes.

The detailed guide (mail setup, upgrades, troubleshooting) is `README.md` inside the zip.

## Scheduled jobs

The installer sets these up for you.

- **Linux:** cron, under root. Check with `sudo crontab -l`. You will see a 5-minute scheduler, plus the daily NVD and CERT-In jobs.
- **Windows:** Task Scheduler, folder **Vulnerix** (`Scheduler`, `NVD daily`, `CERT-IN daily`). They run while the Windows user who installed Vulnerix is logged in.

Change the NVD and CERT-In fetch times in **Admin > Settings**, not in cron or Task Scheduler. The scheduler applies them on its own.

## Project Structure

```
Vulnerix/
├── install.py, install.sh, install.ps1   # one-step installer
├── configure_mail.py                     # mail setup, any time
├── check_install.py                      # optional install health check
├── src/                                  # React frontend
│   ├── pages/
│   └── components/admin/
├── supabase/
│   ├── functions/                        # edge functions (cve-engine, send-email, send-auth-email, ...)
│   └── migrations/                       # SQL schema files
├── nvd_fetcher.py                        # first NVD load
├── daily_nvd_extract.py                  # daily NVD update
├── cert_in_past_data_extract.py          # historical CERT-In
├── daily_cert_extract.py                 # daily CERT-In update
└── global_scheduler.sh / .ps1            # 5-minute scheduler
```

## Database Tables

| Table | Description |
|-------|-------------|
| `nvd_cves` | NVD vulnerability catalogue with CPE version ranges |
| `cert_in_cves` | CERT-IN advisories |
| `vendor_product_map` | Learned vendor/product names that link NVD names to your tech stack names |
| `tech_stack` | User's registered products/vendors (unique per user+vendor+product+version) |
| `tech_stack_results` | Matched vulnerabilities per user (source: nvd / cert_in) |
| `demo_requests` | Demo request form submissions from landing page |
| `contact_messages` | Contact form submissions from authenticated users |

## Key Behaviors

- **Duplicate tech stack prevention**: Same vendor+product+version cannot be added twice per user (enforced at DB and UI level)
- **Cascade delete**: Deleting a tech stack entry automatically removes its matched advisories
- **Version-aware matching**: The CVE engine uses NVD version ranges to only match CVEs that actually affect your specific version
- **Password reset validation**: Only registered users can receive password reset emails
- **Email notifications**: Contact form, demo requests, and advisory alerts all send mail through the mail settings you configure

## Adding a New Vulnerability Source

The CVE engine uses a pluggable matcher pattern. To add a new source:

1. Create a fetcher script (follow `nvd_fetcher.py` as template)
2. Create a DB table for the source data
3. Add a `match_<source>` SQL function
4. Implement `VulnMatcher` interface in `supabase/functions/cve-engine/index.ts`
5. Add to the `MATCHERS` array

## Roadmap
- Introduce Remediation steps using AI (BYOK)
- Integrate CISA-KEV Feeds
- Develop webhook, more notification channels
- Automatic tech stack updation
