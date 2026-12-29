## v3.2.1 (December 2026)

Vulnerix v3.2.1 raises the Free plan to 25 assets and makes the Mac and Windows agents downloadable from a new server.

- **Free plan: 25 assets** (was 10), in total across all clients. Existing Free installs get the new limit after upgrading. Basic (50) and Advance (100) are unchanged.
- **Mac agent:** on a new server, **Add Asset > Mac** showed "Mac agent not published yet". The installer now puts the Mac agent on your server, so the download works right after an install or upgrade. Servers that already have signed Mac releases are left as they are.
- **Windows agent:** **Add Asset > Windows** showed "MSI not uploaded yet" on a new server. The installer now uploads the MSI, unless the server already has one.
- **Fixed: upgrading from v2.0 or older, or from a database set up without the installer, lost the CVE match results and stopped.** Those databases have no record of earlier changes, so the installer ran the old ones again. It now checks which changes are already in the database and skips them. If an earlier upgrade stopped this way, run the installer from this release: it continues where it stopped, and the next CVE matching run builds the match results again.
- **Upgrading from v3.0.x or earlier:** Python 3.10 or newer is required since v3.1.0. See [docs/upgrade.md](docs/upgrade.md).

