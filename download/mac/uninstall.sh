#!/bin/bash
# Vulnerix Agent for macOS - uninstaller.     sudo bash uninstall.sh
# Stops and removes the agent, its settings and logs. The Mac stays listed in Vulnerix until it is
# retired there (Assets > this Mac > Retire agent).
if [ "$(id -u)" -ne 0 ]; then echo "Administrator rights are needed. Run:   sudo bash uninstall.sh"; exit 1; fi
LABEL="com.vulnerix.agent"
R="${VX_ROOT:-}"
launchctl bootout "system/$LABEL" >/dev/null 2>&1
i=0; while launchctl print "system/$LABEL" >/dev/null 2>&1 && [ $i -lt 15 ]; do sleep 1; i=$((i + 1)); done
pkill -f "$R/Library/Vulnerix/Agent/VulnerixAgent --service" >/dev/null 2>&1
rm -f "$R/Library/LaunchDaemons/$LABEL.plist"
rm -rf "$R/Library/Vulnerix" "$R/Library/Application Support/Vulnerix" "$R/Library/Logs/Vulnerix"
echo "Vulnerix Agent removed from this Mac."
echo "To remove it from Vulnerix as well, open Assets > this Mac > Retire agent."
