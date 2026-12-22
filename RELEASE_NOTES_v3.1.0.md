## v3.1.0 (December 2026)

Vulnerix v3.1 adds the macOS agent, fixes CVE matching and asset scanning, and gives the telemetry setting a plain, documented name.

**Before you upgrade:** Python 3.10 or newer is now required (was 3.8). The installer stops with a clear message on older Python.

- **Agents in this release:** Windows and macOS. Add Asset offers only these operating systems, and the server refuses enrollment from any other.
- **macOS agent:** add a Mac from **Assets > Add Asset > Mac**. The agent, its install and uninstall scripts and a script for Jamf or another MDM are in `download/mac/`.
- **Agent installers:** the latest version of each supported agent is in the `download/` folder, with checksums in `download/SHA256SUMS`.
- **Better version matching:** pre-release versions (`8.1.2-beta`), OpenSSL-style letter versions (`1.1.1w`) and versions written with a `v` are now compared correctly, for tech stacks and assets. After upgrading, refresh matches. Details in [CHANGELOG.md](CHANGELOG.md).
- **Chrome and Firefox:** most of their CVEs were missed before. After upgrading, the next scan may show many new matches and alerts.
- **Asset scanning:** programs that Vulnerix didn't know yet are now looked up automatically, build names such as `Q16-HDRI` no longer block a match, and the asset page warns when lookups are still pending.
- **NVD downloads:** network errors are retried, and an incomplete download is reported instead of passing silently.
- **Web app:** asset pages work after a refresh, the Vulnerix icon shows in the browser tab, and the "Page not found" page links back to the dashboard.
- **Telemetry:** the setting is now `TELEMETRY_URL` (plain text, was the base64 `CACHE_ENDPOINT`). The installer migrates it, and a choice to turn it off is kept. The README lists exactly what is sent.
