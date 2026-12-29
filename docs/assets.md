# Assets and agents

[Back to README](../README.md)

**Supported agents in this release: Windows, macOS and Linux.** Agent installers are in the [`download/`](../download) folder (latest version only, checksums in `download/SHA256SUMS`).

## A lightweight agent

The agent is built to run unnoticed on everyday machines. In our tests on a Windows laptop with a 10th-generation Intel Core i5 and 8 GB of RAM, it used about **17 MB of memory** and around **0.01% CPU**.

## Add a machine (asset)

1. Install Vulnerix (see [Install](install.md)) and sign in as an admin. Only admins see Assets and Clients, unless you open them to everyone (see [Security notes](security.md)).
2. Open **Assets > Add Asset**, choose the client and the operating system.
3. **Linux:** run the command shown in Add Asset on the machine. It downloads the agent from your Vulnerix server, checks it and starts it as a service.
   **macOS:** download the zip from Add Asset, unzip it on the Mac and run `sudo bash install.sh` in it.
   **Windows:** download the zip from Add Asset, extract it on the PC, right-click `install.cmd` and choose **Run as administrator**. For GPO, Intune or RMM, use the MSI with the command shown in Add Asset.
4. The machine appears under **Assets** within a few minutes.

Machines are grouped by client. The **Assets** page lists every machine with its software count, vulnerabilities, agent version and last check-in.
