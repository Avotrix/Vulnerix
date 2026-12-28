# Security Policy

Vulnerix is a security tool, and we take vulnerabilities in it seriously. Thank you for helping keep Vulnerix and its users safe.

## Supported versions

Only the latest release receives security fixes. Please upgrade before reporting, if you can.

| Version | Supported |
|---|---|
| 3.2.x (latest) | Yes |
| 3.1.x and earlier | No |

## Reporting a vulnerability

**Please do not open a public issue, discussion or pull request for a security problem.**

Report it privately in one of these ways:

1. **GitHub (preferred):** go to the [Security tab](https://github.com/Avotrix/Vulnerix/security) and choose **Report a vulnerability**. This opens a private advisory that only the maintainers can see.
2. **Email:** support@avotrix.com, with **"Vulnerix security"** in the subject line.

Please include:

- The Vulnerix version and how it is installed (Linux or Windows, Docker version)
- The affected component (web app, Supabase edge function, Python job, installer, Windows, macOS or Linux agent)
- Steps to reproduce, a proof of concept, and the impact you expect
- Whether the issue is already public or known to others

## What to expect

- We acknowledge your report within **3 business days**.
- We confirm whether it is a vulnerability and share our assessment within **10 business days**.
- We aim to release a fix for critical and high severity issues within **30 days**, and keep you updated until then.
- When the fix is released we publish a GitHub security advisory and request a CVE where appropriate. We credit you in the advisory unless you prefer to stay anonymous.

Please give us a reasonable time to fix the issue before disclosing it publicly. We will coordinate the disclosure date with you.

## Scope

In scope:

- The Vulnerix web app, edge functions, database policies and Python jobs in this repository
- The installers (`install.py`, `install.sh`, `install.ps1`) and the Windows, macOS and Linux agent installers published in `download/`

Out of scope:

- Vulnerabilities in third-party software Vulnerix uses (Supabase, Postgres, Docker, npm or Python packages). Please report those to the upstream project. If Vulnerix uses an affected version in a way that is exploitable, that is in scope.
- Wrong or missing CVE data from NVD or CERT-In. Please open a normal issue for matching problems.
- Issues that need a deployment to ignore the hardening steps in the [Security notes](docs/security.md), such as exposing the database or Supabase Studio to the internet.
- Denial of service through traffic volume, social engineering, and physical attacks.

## Safe harbour

We will not take legal action against anyone who researches and reports a vulnerability in good faith under this policy: test only against your own installation, do not access or change other people's data, and do not disrupt services.
