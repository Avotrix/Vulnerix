## v3.5.0 (January 2027)

Vulnerix v3.5.0 shows which Windows PCs and Macs are behind on system updates.

- **New: PCs behind on Windows and macOS updates.** Every Windows PC and Mac is labelled "Up to date", "Update available", "Update overdue" (a missed security update is 14 or more days old) or "Can't tell". The PC's page lists the CVEs that the missing updates fix, the Assets page has a filter, the dashboard counts overdue PCs, and the Excel report has four new columns. Details and limits: docs/assets.md.
- **Counts and mails do not change.** CVEs of missing system updates are not added to the vulnerability counts or the alert mails.
- **No new downloads, no new agent.** The latest builds come from Microsoft's and Apple's own entries in the daily NVD data.
- **Database:** the migration `20270105000000_os_updates.sql` adds two tables and functions, and reads the stored CVEs once. On a large database this can take a minute or more.
- **Fixed:** a link to a page of the Admin panel, such as "Open System Health" in the failed download mail, opened the admin overview instead. It now opens the right page, also after signing in.
