# Assets and agents

[Back to README](../README.md)

**Supported agents in this release: Windows, macOS and Linux.** Agent installers are in the [`download/`](../download) folder (latest version only, checksums in `download/SHA256SUMS`).

## A lightweight agent

The agent is built to run unnoticed on everyday machines. In our tests on a Windows laptop with a 10th-generation Intel Core i5 and 8 GB of RAM, it used about **17 MB of memory** and around **0.01% CPU**.

## Add a machine (asset)

1. Install Vulnerix (see [Install](install.md)) and sign in as an admin. Only admins see Assets and Clients, unless you open them to everyone (see [Security notes](security.md)).
2. Open **Assets > Add Asset**, choose the client and the operating system.
3. **Linux:** run the command shown in Add Asset on the machine. It downloads the agent from your Vulnerix server, checks it and starts it as a service.
   **macOS:** download the zip from Add Asset, unzip it on the Mac and run `sudo bash install.sh` in it.
   **Windows:** download the zip from Add Asset, extract it on the PC, right-click `install.cmd` and choose **Run as administrator**. For GPO, Intune or RMM, use the MSI with the command shown in Add Asset.
4. The machine appears under **Assets** within a few minutes.

Machines are grouped by client. The **Assets** page lists every machine with its software count, vulnerabilities, agent version and last check-in.

## Reports

- **Assets > Download report** saves one Excel workbook for the assets shown (client filter and search apply): Summary, Assets, Software, Vulnerabilities (CVE IDs grouped per asset, program, version, vendor and product; long lists are split into "part 1/2" rows) and Vulnerability details (one row per CVE).
- On an asset page, **Download vulnerabilities** and **Download software** save that machine's lists.

## Linux vulnerabilities

Linux distributions fix security issues without changing the upstream version (for example OpenSSL `3.0.13-0ubuntu3.18` on Ubuntu 24.04), and NVD only knows upstream versions. For Ubuntu and Debian packages, asset matching therefore also asks the distribution's own data, through [OSV](https://osv.dev), for the exact installed package version:

- a CVE the distribution has fixed in the installed version is not shown; the program's scan reason counts these;
- a CVE the distribution does not list for the package is shown as low confidence;
- CVEs that NVD has not analysed yet (no CPE data) are found through the CVE's "affected" data by package or source package name, version-checked, and then go through the same distribution check.

The kernel (`linux-image-*` and the other kernel packages) is not matched: upstream kernel versions and git ranges do not apply to distribution kernels.

**Network:** each Linux scan sends the package names, versions and the distribution release (for example `Ubuntu:24.04:LTS`) to `api.osv.dev`; no hostname, IP address, user or client name. If `api.osv.dev` cannot be reached, the NVD result is kept unchanged.

## Windows and macOS updates

Every Windows PC (Windows 10, Windows Server 2016 and newer) and every Mac has a label on the Assets page and on its own page:

| Label | Meaning |
| --- | --- |
| Up to date | It has the latest known security update for its Windows or macOS version |
| Update available | A newer security update came out less than 14 days ago |
| Update overdue | A missed security update is 14 or more days old |
| Can't tell | Not enough data; point at the label to see why |

The PC's page (Hotfixes or macOS updates tab) shows the installed and the latest build and the CVEs that the missing updates fix. These CVEs are **not** part of the vulnerability counts or the alert mails. The dashboard counts overdue PCs, and the Excel report has the same columns. 14 days is the limit of the UK [Cyber Essentials](https://www.ncsc.gov.uk/files/cyber-essentials-requirements-for-it-infrastructure-v3-3.pdf) scheme for serious fixes.

**Where it comes from:** Microsoft and Apple state in each CVE which build fixes it. Vulnerix reads this from the daily NVD download, so nothing else is contacted and agents do not change. An update is known after the first download that has its CVEs, usually a day or so after it came out.

**Limits:**

- Only security updates count, not optional or feature updates. For a Windows or macOS version without security updates, see the "Support ended" label.
- Windows 11 Enterprise and Education (24H2 and newer) and Windows Server (2025, and 2022 Azure Edition) can use hotpatching, which has its own build numbers. When that could explain the difference, the label is "Can't tell".
- Versions with no CVEs in your database yet are "Can't tell". This depends on the first year you chose for the NVD download.

## End of support

An operating system, or a program on Windows and macOS, that no longer gets security updates is labelled "Support ended", and "Support ends in N days" in the last 90 days. The dates come from [endoflife.date](https://endoflife.date) and, for a few products, from the maker's own page; the label links to the source. Programs that are not labelled may simply have no data there.

On Linux only the distribution itself is labelled: it keeps patching packages whose original maker has stopped.

## Agent updates

Each Vulnerix release ships the latest agents in `download/`, with their Avotrix release signatures in `download/SIGNATURES`. The installer publishes a bundled agent on your server when the server does not have that version or a newer one yet.

- **Plans with remote updates (Advance):** agents update themselves to the new version. They check the release signature and refuse an update without a valid one.
- **Other plans:** the asset page shows "Update available"; run the install command from Add Asset again on the machine. The asset and its history stay the same.
