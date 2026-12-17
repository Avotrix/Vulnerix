## v3.1.0 (December 2026)

Vulnerix v3.1 adds the macOS agent and fixes version matching.

- **Agents in this release:** Windows and macOS. Add Asset offers only these operating systems, and the server refuses enrollment from any other.
- **macOS agent:** add a Mac from **Assets > Add Asset > Mac**. The agent, its install and uninstall scripts and a script for Jamf or another MDM are in `download/mac/`.
- **Agent installers:** the latest version of each supported agent is in the `download/` folder, with checksums in `download/SHA256SUMS`.
- **Better version matching:** pre-release versions (`8.1.2-beta`), OpenSSL-style letter versions (`1.1.1w`) and versions written with a `v` are now compared correctly, for tech stacks and assets. After upgrading, refresh matches. Details in [CHANGELOG.md](CHANGELOG.md).
