<p align="center">
  <img width="700" alt="Vulnerix" src="https://github.com/user-attachments/assets/e6b414d0-b73f-45f0-b40c-54922559d0f9" />
</p>

<h3 align="center">Know which CVEs and CERT-In advisories affect your exact products and versions.<br/>Free, open source, self-hosted.</h3>

<p align="center">
  <a href="https://github.com/Avotrix/Vulnerix/releases/latest"><img alt="Latest release" src="https://img.shields.io/github/v/release/Avotrix/Vulnerix?sort=semver"></a>
  <a href="LICENSE"><img alt="License: AGPL v3" src="https://img.shields.io/badge/License-AGPL_v3-blue.svg"></a>
  <a href="https://github.com/Avotrix/Vulnerix/actions/workflows/ci.yml"><img alt="CI" src="https://github.com/Avotrix/Vulnerix/actions/workflows/ci.yml/badge.svg"></a>
  <a href="https://github.com/Avotrix/Vulnerix/actions/workflows/codeql.yml"><img alt="CodeQL" src="https://github.com/Avotrix/Vulnerix/actions/workflows/codeql.yml/badge.svg"></a>
  <a href="https://scorecard.dev/viewer/?uri=github.com/Avotrix/Vulnerix"><img alt="OpenSSF Scorecard" src="https://api.scorecard.dev/projects/github.com/Avotrix/Vulnerix/badge"></a>
  <a href="https://github.com/Avotrix/Vulnerix/commits/main"><img alt="Last commit" src="https://img.shields.io/github/last-commit/Avotrix/Vulnerix"></a>
  <a href="https://github.com/Avotrix/Vulnerix/stargazers"><img alt="GitHub stars" src="https://img.shields.io/github/stars/Avotrix/Vulnerix?style=social"></a>
</p>

<p align="center">
  <a href="#quick-start">Quick start</a> ·
  <a href="#features">Features</a> ·
  <a href="docs/install.md">Install guide</a> ·
  <a href="#documentation">Docs</a> ·
  <a href="https://vulnerix.avotrix.in/">Website</a>
</p>

---

Vulnerix is an open-source vulnerability intelligence and reporting platform for **MSMEs and the MSSPs that serve them**. Tell it what you run, or let its agent find out (agents supports Windows, Mac and Linux) , and it matches that against **NVD CVEs** and **CERT-In advisories**, then tells you on a dashboard and by email which of your products and versions are affected and what to do about it.

Open source gave us the foundation. This is our way of giving back, built in India 🇮🇳 for small and growing businesses everywhere.

## Demo

https://github.com/user-attachments/assets/2ebc7bae-6002-4256-91c9-f12d3b05a498

## Why Vulnerix

- **Version-accurate, not keyword noise.** Matches vendor, product and version ranges from NVD CPE data, and still works for the many new CVEs that NVD no longer gives CPE data. See [How matching works](#how-matching-works).
- **CERT-In built in.** Indian advisories are shown when their CVEs are confirmed for your product and version, alongside NVD.
- **Runs on your own server.** Your tech stack and asset data stay in your own database. One installer for Linux and Windows, no cloud account needed.
- **Made for small teams and MSSPs.** Group machines by client, send alerts and digests to the right people, and get AI-written remediation steps.
- **Free and open source** under the [AGPL-3.0](LICENSE).

## Features

| | |
|---|---|
| **Tech stack matching** | Add products and versions by hand; matches refresh on your schedule |
| **Assets and agents** | Lightweight agents for Windows, macOS and Linux report installed software, hardware and network details; the Windows agent uses about 17 MB of memory and ~0.01% CPU ([guide](docs/assets.md)) |
| **Clients** | Group assets per customer, made for MSSPs |
| **NVD + CERT-In feeds** | Daily download of new and changed CVEs and CERT-In advisories |
| **Fix these first** | Ranks what to update by real attacks: known-exploited CVEs (CISA KEV) first, then those most likely to be exploited (EPSS) |
| **End-of-support labels** | Shows which products no longer get security updates, or stop within 90 days, and says so in the alert mail |
| **Dashboard and advisories** | See affected products, severities and advisories in one place |
| **Email alerts and digests** | Gmail, Microsoft 365 (Graph or SMTP) or any SMTP server |
| **AI remediation** | Suggested fix steps for a vulnerability, using an OpenAI-compatible provider |
| **Secure by default** | New secrets on every install, email-verified signup, database bound to localhost ([security notes](docs/security.md)) |

## Quick start

You need Docker, Git, Python 3.10+, 4 GB RAM and a free [NVD API key](https://nvd.nist.gov/developers/request-an-api-key) (it arrives by email in a few minutes). Download `Vulnerix-v3.5.0.zip` from the [latest release](https://github.com/Avotrix/Vulnerix/releases/latest).

**Linux (Ubuntu 22.04+ / Debian 12+)**

```bash
sudo mkdir -p /opt/vulnerix && cd /opt/vulnerix
sudo unzip /path/to/Vulnerix-v3.5.0.zip
cd Vulnerix && sudo bash install.sh
```

**Windows 10 / 11 (PowerShell, Docker Desktop running)**

```powershell
mkdir C:\Vulnerix ; cd C:\Vulnerix
Expand-Archive C:\path\to\Vulnerix-v3.5.0.zip -DestinationPath C:\Vulnerix
cd C:\Vulnerix\Vulnerix ; powershell -ExecutionPolicy Bypass -File .\install.ps1
```

The installer asks all its questions at the start, then runs on its own for 10 to 20 minutes. Open the web address it prints, log in with the admin account, and add your products under **Tech Stack**. The first CVE download continues in the background for 15 to 45 minutes.

Full details, every installer question, mail setup and file locations: **[Install guide](docs/install.md)**.

## How matching works

- **CPE first.** NVD's CPE data (vendor:product + version ranges) is used where it exists.
- **CVEs without CPE.** Since April 2026 NVD adds CPE only to some CVEs. For the rest Vulnerix uses NVD's "Affected Products" block (data from the CVE's source), with the same version checks.
- **When both disagree**, the CVE source's own data wins (it is often the vendor); data from a third party loses to CPE.
- **Product names are learned automatically** from CVEs that have both kinds of data (for example `n8n-io / n8n` = `n8n:n8n`, `Splunk / Splunk Enterprise` = `splunk:splunk`). No manual alias list. Refreshed with every NVD download.
- **CERT-In** advisories are shown only when their CVEs are confirmed by NVD for your product and version.
- **Tech stack names:** use the NVD spelling (lower case, `_` for spaces), for example `php` / `php`, `grafana` / `grafana`, `fortinet` / `fortios`. Leading and trailing spaces are removed automatically.

## Documentation

| Guide | What is in it |
|---|---|
| [Install](docs/install.md) | Requirements, ports, installer questions, mail setup, where files are |
| [Assets and agents](docs/assets.md) | Add machines with the Windows, macOS or Linux agent |
| [Run and maintain](docs/operations.md) | Scheduled jobs, common changes, changing the web address, uninstall |
| [Upgrade](docs/upgrade.md) | Upgrade from v2.x |
| [Security notes](docs/security.md) | What is built in and how to harden an internet-facing server |
| [Troubleshooting](docs/troubleshooting.md) | Common problems and fixes |
| [Architecture](docs/architecture.md) | How the pieces fit together, project layout |
| [Release notes](RELEASE_NOTES_v3.5.0.md) · [Changelog](CHANGELOG.md) | What changed in each version |

## Telemetry

Vulnerix sends one small, anonymous usage ping a day so we can see how many installs are active and which versions are in use. That's all it is used for.

| | |
|---|---|
| **What is sent** | The install ID (a random name such as `tulip-4821-a1b2c3d4`, made at install time and not linked to any hardware, network or account), the Vulnerix version, the OS (`linux` or `windows`) and the install date. |
| **What is never sent** | Your tech stack, assets, CVE matches, users, email addresses or anything else from your database. |
| **Where** | `https://telemetry-vulnerix.avotrix.in/v1/ping`, at most once a day, from the scheduler (`global_scheduler.sh` / `global_scheduler.ps1`). As with any web request, the server sees your public IP address. |
| **Turn it off** | Set `TELEMETRY_URL=""` in the Vulnerix `.env` file. The installer keeps your choice when you re-run or upgrade. |

## Contributing

Bug reports, wrong-match reports, docs and code are all welcome. Read [CONTRIBUTING.md](CONTRIBUTING.md) to get started, and please follow our [Code of Conduct](CODE_OF_CONDUCT.md). Found a security problem? Report it privately as described in [SECURITY.md](SECURITY.md).

If Vulnerix is useful to you, please give it a star. It helps other teams find it.

## License

Copyright (C) 2026 Avotrix.

Vulnerix is free software: you can redistribute it and/or modify it under the terms of the [GNU Affero General Public License v3.0](LICENSE) as published by the Free Software Foundation.

In short: you may use, self-host, modify and share Vulnerix, including commercially. If you distribute it, or let others use a modified version over a network (for example as a hosted service), you must make the complete source of your version available under the same license.

Vulnerix is distributed in the hope that it will be useful, but WITHOUT ANY WARRANTY; without even the implied warranty of MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the license for details.

<p align="center">Built with care by <a href="https://avotrix.com">Avotrix</a></p>
