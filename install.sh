#!/bin/bash
# Vulnerix v3.1.0 installer - Linux. Run from the Vulnerix folder:  sudo bash install.sh
# All logic is in install.py (same installer as Windows).
set -e
cd "$(dirname "$0")"
if ! command -v python3 >/dev/null 2>&1; then
  echo "[STOP] python3 not found. Ubuntu/Debian: apt install python3 python3-venv"
  exit 1
fi
exec python3 install.py "$@"
