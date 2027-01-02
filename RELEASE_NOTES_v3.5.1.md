## v3.5.1 (January 2027)

Vulnerix v3.5.1 corrects two labels for missing Windows and macOS updates.

- **Fixed:** a Windows 11 Enterprise or Education PC or a Windows Server 2025 that uses hotpatching could be labelled "Update available" or "Update overdue" although it was up to date, in a month with an extra (out-of-band) update. It is now "Can't tell".
- **Fixed:** a Mac could be labelled "Up to date" although it was not, when Apple published several CVEs of an older update late. This could happen on installs with little CVE history.
- **Database:** the migration `20270106000000_os_updates_fixes.sql` replaces two functions.
