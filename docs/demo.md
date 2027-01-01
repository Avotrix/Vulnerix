# Public demo

Vulnerix can offer a demo that needs no account. Visitors click **Try Live Demo**, or open `https://your-server/demo`, and see the Dashboard, Fix these first, Advisories, Tech Stack, Assets and Clients pages filled with sample data.

It is off by default. Most installs are for one organisation and don't need it.

## Turn it on or off

1. In `.env`, set `VITE_DEMO="true"` (or `"false"`).
2. Rebuild the web app: `sudo bash fe_build_deploy.sh`, or run the installer again.

There is no database change.

## What a visitor can do

- Look at every page, search, filter, open an asset, export the sample tech stack and see a sample AI remediation.
- Everything that would add, change, delete or send something shows **Sign up to use this feature** instead.

## Why it is safe to publish

- The demo is not a shared login. No account, password or session exists for it.
- The sample data is part of the web app. While the demo is open, the app does not create a connection to your server's API, so the demo cannot read or change real data or send email.
- It lasts for one browser tab. Someone who is signed in stays signed in in their other tabs.

## The sample data

The companies, people and PCs are invented. The CVEs are real: scores, descriptions and fixed versions come from the CVE Program records, and the CERT-In note numbers were checked on cert-in.org.in. Exploit data comes from CISA KEV and EPSS by FIRST, as of 2026-12-30, and end-of-support dates from endoflife.date, as of 2027-01-01. Only the "last modified" dates are moved, so the demo always looks current.

The data is in `src/demo/data.ts` and `src/demo/cves.json`. When a page starts to read a new table or database function, add sample rows there; `tests/demo.test.tsx` opens every page and fails if something is missing.

To lock a new button in the demo, add `data-demo-lock` to it. Writes that are not marked are still refused by `src/demo/client.ts`.
