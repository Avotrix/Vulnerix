## v3.2.0 (December 2026)

Vulnerix v3.2 adds the Linux agent.

- **Agents in this release:** Windows, macOS and Linux. Add Asset offers only these operating systems, and the server refuses enrollment from any other.
- **Linux agent 1.0.0:** add a Linux machine from **Assets > Add Asset > Linux**. The agent for 64-bit Intel/AMD (`amd64`) and ARM (`arm64`) machines and its install script are in `download/linux/`. It reports the packages installed with dpkg, rpm or pacman, and snap and flatpak packages.
- **Installing the Linux agent:** the installer puts the Linux agent on your server, so the command in **Add Asset > Linux** works right after an install or upgrade.
- **Linux package names matched to NVD:** 99 reviewed mappings from Debian and Ubuntu package names to NVD products, for example `libssl3t64` to OpenSSL, `libc6` to glibc and `libcurl4t64` to curl. They are added by the migration `20261224000000_linux_package_aliases.sql` and can be changed by an admin like any other software alias.
- **Known limitation:** Linux distributions fix security issues without changing the upstream version (for example OpenSSL `3.0.13-0ubuntu3.18` on Ubuntu 24.04). NVD only knows upstream versions, so a Linux asset can list CVEs that the distribution has already patched. Check the distribution's security tracker before acting on a Linux result.
- **Agent installers:** the latest version of each supported agent is in the `download/` folder, with checksums in `download/SHA256SUMS`.
- **Upgrading from v3.0.x or earlier:** Python 3.10 or newer is required since v3.1.0. See [docs/upgrade.md](docs/upgrade.md).

