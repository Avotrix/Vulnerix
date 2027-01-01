## v3.3.0 (January 2027)

Vulnerix v3.3.0 shows which products, operating systems and programs no longer get security updates, on the web pages and in the alert mails.

- **Before you upgrade:** the scheduler now contacts `endoflife.date` once a day, and accounts with alert mails may get one mail that lists every product already out of support (see below). Run the installer again as usual.
- **New: end-of-support labels.** Tech Stack shows "Support ended" or "Support ends in N days" (from 90 days ahead) next to a version, the dashboard lists these products, and the Assets pages label operating systems and, on Windows and macOS, programs. Products without data say "Support date unknown". CVE counts and results do not change.
- **Alert mails get a "No longer supported" section.** Each product is mentioned once when support ends within 90 days and once when it has ended. If there is nothing else to report, a short mail with only this section is sent on the account's normal schedule, also when "all clear" mails are off. The first mail after the upgrade can list several products.
- **New daily download.** The scheduler starts `support_dates.py`, which downloads one public file from `endoflife.date`. Nothing about your install is sent. Set `SUPPORT_DATES="off"` in `.env` to turn it off. The migration `20270102000000_support_dates.sql` only adds new tables and functions.
- **CERT-In around New Year:** in January and February the daily download also checks last year's advisory numbers. Before, an advisory published after 1 January with last year's number was missed.
- **Updated components:** the web app is built with Node.js 26, and its libraries, the Inter font and `python-dotenv` are updated.
