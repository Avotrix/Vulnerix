## v3.4.0 (January 2027)

Vulnerix v3.4.0 tells admins when a CVE or CERT-In download fails, is incomplete or does not run.

- **Before you upgrade:** if a download is already failing on your server, all admins get a mail about it within minutes of its next run. Run the installer again as usual.
- **New: warning about failed downloads.** When the daily NVD or CERT-In download fails, is incomplete or does not run, admins see a warning on the Dashboard and in the Admin panel with the reason and the date of the last complete download. Every admin also gets a mail when the problem starts, and once a week while it lasts. The warning goes away after the next complete download.
- **Downloads check themselves.** The NVD download compares the CVEs of the last 30 days with NVD's own count and downloads the period again when some are missing. The CERT-In download compares what is stored with CERT-In's own list, so an advisory number that CERT-In skipped no longer stops the download, and missed advisories are loaded.
- **Fixed:** an advisory that could not be read from CERT-In was skipped for good when a later one was stored. A wrong or expired NVD key was treated as "no new CVEs"; it is now reported.
- **Mail:** nothing is sent while mail is not set up or while notifications are turned off in Admin > Settings. What to do about a warning: docs/operations.md, "When a download fails".
- **Database:** the migration `20270103000000_download_status.sql` only adds a table, functions and a trigger.
