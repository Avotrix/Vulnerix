#!/usr/bin/env bash
# One-time setup of an Ubuntu 22.04/24.04 (or Debian 12) dev host for .github/workflows/dev-deploy.yml.
#
#   sudo bash setup-linux-host.sh <runner-registration-token> [runner-user]
#
# Get the token from GitHub > Avotrix/Vulnerix > Settings > Actions > Runners > New self-hosted runner
# (valid for one hour). runner-user defaults to the user who ran sudo.
# Installs Docker Engine + Compose v2 (Docker's apt repository), git, python3 + venv, cron, then the
# GitHub Actions runner as a systemd service for runner-user, labelled vulnerix-dev.
# Safe to run again: steps already done are skipped.
set -euo pipefail
# No interactive prompts from apt or needrestart (its menu would be hidden and the run would hang).
export DEBIAN_FRONTEND=noninteractive NEEDRESTART_MODE=a

TOKEN="${1:?usage: sudo bash setup-linux-host.sh <runner-registration-token> [runner-user]}"
RUSER="${2:-${SUDO_USER:-}}"
REPO_URL="https://github.com/Avotrix/Vulnerix"
[ "$(id -u)" -eq 0 ] || { echo "Run with sudo."; exit 1; }
[ -n "$RUSER" ] && [ "$RUSER" != root ] || { echo "Give the (non-root) user the runner should run as."; exit 1; }
RHOME="$(getent passwd "$RUSER" | cut -d: -f6)"
RDIR="$RHOME/actions-runner"

case "$TOKEN" in TOKEN|"<"*) echo "Replace TOKEN with the runner registration token from GitHub."; exit 1;; esac

echo "== packages"
# A VM installed from an ISO can keep a "cdrom" apt source, which breaks apt-get update.
for f in $(grep -rls cdrom /etc/apt/sources.list /etc/apt/sources.list.d/ 2>/dev/null); do
  sed -i.bak -E '/cdrom/s/^[[:space:]]*deb/# deb/' "$f"
done
apt-get update -q
apt-get install -y -q ca-certificates curl git python3 python3-venv python3-pip cron jq tar

echo "== Docker Engine"
if ! command -v docker >/dev/null || ! docker compose version >/dev/null 2>&1; then
  install -m 0755 -d /etc/apt/keyrings
  . /etc/os-release
  curl -fsSL "https://download.docker.com/linux/$ID/gpg" -o /etc/apt/keyrings/docker.asc
  chmod a+r /etc/apt/keyrings/docker.asc
  echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/$ID $VERSION_CODENAME stable" \
    > /etc/apt/sources.list.d/docker.list
  apt-get update -q
  apt-get install -y -q docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
fi
systemctl enable --now docker cron
usermod -aG docker "$RUSER"
docker run --rm hello-world >/dev/null && echo "docker OK: $(docker --version); $(docker compose version)"

echo "== GitHub Actions runner"
if [ ! -f "$RDIR/.runner" ]; then
  ver="$(curl -fsSL https://api.github.com/repos/actions/runner/releases/latest | jq -r .tag_name | sed 's/^v//')"
  arch="$(dpkg --print-architecture)"; [ "$arch" = amd64 ] && arch=x64
  pkg="actions-runner-linux-$arch-$ver.tar.gz"
  sudo -u "$RUSER" mkdir -p "$RDIR"
  sudo -u "$RUSER" curl -fsSL -o "$RDIR/$pkg" "https://github.com/actions/runner/releases/download/v$ver/$pkg"
  sudo -u "$RUSER" tar -xzf "$RDIR/$pkg" -C "$RDIR"
  rm -f "$RDIR/$pkg"
  "$RDIR/bin/installdependencies.sh" >/dev/null
  sudo -u "$RUSER" "$RDIR/config.sh" --unattended --url "$REPO_URL" --token "$TOKEN" \
    --name "vulnerix-dev-$(hostname)" --labels vulnerix-dev --work _work --replace
  (cd "$RDIR" && ./svc.sh install "$RUSER" && ./svc.sh start)
else
  echo "runner already configured in $RDIR"
fi
(cd "$RDIR" && ./svc.sh status | grep -E "Active|active" || true)

echo
echo "Done. The runner '$(hostname)' should show as Idle under Settings > Actions > Runners."
echo "Optional: put the NVD key in $RHOME/.vulnerix-dev-secrets/nvd-api-key.txt (if no NVD_API_KEY secret)."
