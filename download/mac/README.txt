Vulnerix Agent for macOS __VX_VERSION__  -  client: __VX_CLIENT__
========================================================================

Requirements: macOS 12 Monterey or later (Apple Silicon or Intel), an administrator account,
and network access to the Vulnerix server (__VX_URL__).

INSTALL (one Mac)
  1. Unzip this file (double-click it in Finder).
  2. Open Terminal (Applications > Utilities > Terminal).
  3. Type  cd  and a space, drag the unzipped folder onto the Terminal window, press Return.
  4. Run:   sudo bash install.sh        (enter your Mac password when asked)

  The installer prints OK for each step and ends with SUCCESS. The Mac then appears under
  Assets in Vulnerix within a few minutes. macOS may show "Background Items Added" for
  Vulnerix Agent: this is expected, the agent runs as a background service.

  If it ends with FAILED or NOT CONFIRMED, a report zip is saved on your Desktop
  (vulnerix-mac-report-....zip). Send that file to your Vulnerix administrator.
  The result is also written to vulnerix-install-result.txt in this folder.

DEPLOY WITH JAMF
  Add jamf-install.sh as a Script in Jamf Pro and run it from a policy. It downloads the
  agent from Vulnerix itself. Parameter 4 = enrollment token, Parameter 5 = server URL
  (both are already filled in for this client and can be left empty).
  The token stops adding new Macs when it expires or reaches its max uses; create a new
  token in Vulnerix for later roll-outs.

UNINSTALL
  sudo bash uninstall.sh

WHAT THE AGENT DOES
  Runs as a launchd service (com.vulnerix.agent), checks in with Vulnerix every 15 minutes and sends
  an inventory every hour (your administrator can change both): installed applications, Homebrew software, macOS
  updates, network adapters, disks and basic hardware details. It does not read files,
  documents, browsing data or passwords.

  Files: /Library/Vulnerix/Agent (program), /Library/Application Support/Vulnerix/Agent
  (settings, root only), /Library/Logs/Vulnerix (logs).
