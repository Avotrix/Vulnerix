## v3.5.2 (January 2027)

Vulnerix v3.5.2 sorts advisories by severity.

- **Advisories:** the list is now sorted by severity: Critical, High, Medium, Low, then Info. Within a severity the newest come first. Before, the list was sorted by date only.
- **Fixed:** an account with more than 1,000 stored advisories saw only the newest 1,000 on the Dashboard and the Advisories page, so its counts can go up after the upgrade. Alert mails are unchanged.
- **Upgrading:** run the installer again as usual. There are no database changes.
