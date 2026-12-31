# Contributing to Vulnerix

Thank you for helping make Vulnerix better. Bug reports, wrong-match reports, documentation fixes and code are all welcome.

By taking part you agree to follow our [Code of Conduct](CODE_OF_CONDUCT.md).

## Before you start

- **Security problems:** do not open a public issue. Follow [SECURITY.md](SECURITY.md).
- **Bugs and wrong CVE matches:** open an [issue](https://github.com/Avotrix/Vulnerix/issues/new/choose) using the matching form.
- **New features or larger changes:** open a feature request first so we can agree on the approach before you spend time on code.
- **Small fixes** (typos, docs, obvious bugs): go straight to a pull request.

## Project layout

| Path | What it is |
|---|---|
| `src/` | Web app (React, Vite, TypeScript, Tailwind, shadcn/ui) |
| `supabase/functions/` | Edge functions (Deno, TypeScript): CVE engine, matching, mail, agent API |
| `supabase/migrations/` | Database schema and row-level security policies |
| `*.py`, `tools/` | Python jobs: NVD and CERT-In download, CPE matching, schedulers, installer |
| `deploy/`, `Dockerfile`, `nginx-spa.conf` | Container and deployment files |
| `docs/` | Extra documentation |

## Development setup

You need Node.js 20+ (24 recommended), Python 3.10+ and Docker.

1. Install a working Vulnerix with the installer (see the [Install guide](docs/install.md)). This gives you the database, Supabase and a filled-in `.env`.
2. Web app:
   ```bash
   npm ci
   npm run dev      # starts Vite on http://localhost:8080 using VITE_* values from .env
   ```
3. Python jobs:
   ```bash
   python3 -m venv .venv && . .venv/bin/activate
   pip install -r requirements.txt
   ```
4. Edge functions: after changing anything in `supabase/functions/`, deploy them to your local Supabase with `./deploy-functions.sh` (Linux) or `deploy-functions.ps1` (Windows).

Never commit a real `.env`, API keys, or data from a real customer.

## Before you open a pull request

```bash
npm run lint
npx vitest run
npm run build
```

- Keep each pull request to one change, and describe what it does and how you tested it.
- Add or update tests when you change matching logic or validation.
- Database changes go in a new file in `supabase/migrations/`; never edit a migration that has already been released.
- Update the README or `docs/` when you change how something is installed or used, and add a line to `CHANGELOG.md`.

## Sign your commits (DCO)

Vulnerix uses the [Developer Certificate of Origin](https://developercertificate.org/) (DCO). By signing off a commit you confirm that you wrote the change, or otherwise have the right to submit it, under the project's license ([AGPL-3.0](LICENSE)).

Add the sign-off with `-s`:

```bash
git commit -s -m "Fix version range check for CVEs without CPE"
```

This adds a line like this to the commit message, using your real name and email:

```
Signed-off-by: Your Name <you@example.com>
```

Forgot? Run `git commit --amend -s` for the last commit, or `git rebase --signoff main` for all commits in your branch, then force-push your branch.

## Releases

A release is published automatically when a pull request that raises the version is merged to `main` and the tests pass. Other merges publish nothing: their `CHANGELOG.md` lines collect under `## Unreleased` until the next version.

To start a version, run this on a new branch and open a pull request with the result:

```bash
python .github/scripts/release.py prepare 3.3.0 "Vulnerix v3.3.0 adds ..."
```

It changes the version everywhere it is written, moves the "Unreleased" lines into the new version and creates `RELEASE_NOTES_v3.3.0.md`, which becomes the text of the release. Merging that pull request creates the tag, the release and `Vulnerix-v3.3.0.zip`. The "Release package" check fails if a version number or the notes were forgotten, or if the zip would contain a `.env`, a key or a database copy.

## Licensing

Vulnerix is licensed under the [GNU AGPL v3.0](LICENSE). Your contributions are licensed under the same terms.
