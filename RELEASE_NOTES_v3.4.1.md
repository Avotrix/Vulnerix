## v3.4.1 (January 2027)

Vulnerix v3.4.1 recognises more products when it checks which ones no longer get security updates.

- **Before you upgrade:** more products get a support label, so accounts with alert mails may get one more mail that lists the newly recognised products that are out of support or close to it. Run the installer again as usual.
- **Dates from the makers' own pages** for products that endoflife.date does not have: Sophos Firewall, Seqrite Endpoint Security, Portainer, n8n, BookStack, Nginx Proxy Manager, Uptime Kuma and Dashy. The label links to the page. They are in `support_extra.json`; docs/operations.md explains how to add one.
- **More names are recognised.** About 190 products, for example Microsoft SharePoint, F5 BIG-IP, Samba, OpenVPN and Oracle Database, had dates but were not found. They are now found by vendor and product name, and also when the two were filled in the wrong way round.
- **Still "Support date unknown":** products whose maker publishes no dates. OpenSSH stays unknown on purpose, because Linux distributions keep patching the version they ship.
- **Database:** the migration `20270104000000_support_names.sql` replaces one function. Nothing new is downloaded.
