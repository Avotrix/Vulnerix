#!/usr/bin/env bash
# Fresh Vulnerix deployment on the dev Docker host, used by .github/workflows/dev-deploy.yml.
#
# Every run:
#   1. removes the previous dev deployment (containers, Supabase folder, database, cron jobs)
#   2. copies the checked-out code to $VX_DEV_ROOT/Vulnerix
#   3. runs install.py with no questions (answers come from the environment)
#   4. runs check_install.py --quick and deploy/dev/smoke_test.py
#
# Required environment:
#   NVD_API_KEY         a working NVD API key (the installer checks it with NVD)
#   VX_ADMIN_PASSWORD   password for the dev admin account (12+ chars, upper, lower, digit, special)
# Optional:
#   VX_ADMIN_EMAIL      default admin@vulnerix.dev
#   VX_HOST             address other PCs use for this box, default: the box's own LAN IP
#   VX_WEB_PORT         default 8080
#   VX_API_PORT         default 8000
#   VX_DEV_ROOT         default $HOME/vulnerix-dev
#   VX_NVD_START_YEAR   default: this year (small first CVE download)
#   VX_REPORT           file to write the Markdown summary to
set -uo pipefail

SRC="$(cd "$(dirname "$0")/../.." && pwd)"
ROOT="${VX_DEV_ROOT:-$HOME/vulnerix-dev}"
APP="$ROOT/Vulnerix"
SB_REPO="$ROOT/supabase"
WEB_PORT="${VX_WEB_PORT:-8080}"
API_PORT="${VX_API_PORT:-8000}"
HOST="${VX_HOST:-$(hostname -I 2>/dev/null | awk '{print $1}')}"
HOST="${HOST:-localhost}"
ADMIN_EMAIL="${VX_ADMIN_EMAIL:-admin@vulnerix.dev}"
NVD_YEAR="${VX_NVD_START_YEAR:-$(date +%Y)}"
REPORT="${VX_REPORT:-/dev/null}"
LOG_DIR="${RUNNER_TEMP:-/tmp}/vulnerix-dev-logs"
mkdir -p "$LOG_DIR"

case "$ROOT" in /|"$HOME"|"$HOME/"|"") echo "VX_DEV_ROOT must be a folder of its own, not $ROOT"; exit 1;; esac
: "${NVD_API_KEY:?NVD_API_KEY is not set (add it as a repository secret)}"
: "${VX_ADMIN_PASSWORD:?VX_ADMIN_PASSWORD is not set (add DEV_ADMIN_PASSWORD as a repository secret)}"

step() { echo; echo "::group::$*"; }
endstep() { echo "::endgroup::"; }

# ---------------------------------------------------------------- 1. teardown
step "Remove the previous dev deployment"
pkill -f "$APP/tools/initial_load.py" 2>/dev/null || true
if [ -f "$SB_REPO/docker/docker-compose.yml" ]; then
  (cd "$SB_REPO/docker" && docker compose down -v --remove-orphans) || true
fi
# Containers with the fixed Vulnerix / Supabase names, whichever folder started them.
names=$(docker ps -a --format '{{.Names}}' | grep -E '^(supabase-|vulnerix-frontend$)' || true)
[ -n "$names" ] && docker rm -f $names
docker image rm -f vulnerix-frontend >/dev/null 2>&1 || true
# The database files belong to the container's postgres user, so delete them from a container.
if [ -d "$ROOT" ]; then
  docker run --rm -v "$ROOT:/wipe" alpine sh -c 'rm -rf /wipe/* /wipe/.[!.]* 2>/dev/null; true'
fi
# Cron jobs the installer added for the previous copy.
crontab -l 2>/dev/null | grep -vE 'global_scheduler.sh|daily_nvd_extract.py|daily_cert_extract.py|# Vulnerix scheduler|# NVD fetch|# CERT-IN fetch' | crontab - || true
mkdir -p "$APP"
endstep

# ---------------------------------------------------------------- 2. copy code
step "Copy the code under test to $APP"
tar -C "$SRC" --exclude=.git --exclude=node_modules -cf - . | tar -C "$APP" -xf -
echo "commit: ${GITHUB_SHA:-$(git -C "$SRC" rev-parse HEAD 2>/dev/null)}"
endstep

# ---------------------------------------------------------------- 3. install
step "Run the installer (no questions)"
start=$(date +%s)
# Questions left after the flags: admin password, then "Keep Supabase Studio running?" (no).
printf '%s\nn\n' "$VX_ADMIN_PASSWORD" | python3 "$APP/install.py" \
  --site-url "http://$HOST:$WEB_PORT" --api-url "http://$HOST:$API_PORT" \
  --web-port "$WEB_PORT" --api-port "$API_PORT" \
  --admin-email "$ADMIN_EMAIL" --nvd-key "$NVD_API_KEY" --nvd-start-year "$NVD_YEAR" \
  --no-mail 2>&1 | tee "$LOG_DIR/install.log"
install_rc=${PIPESTATUS[1]}
install_secs=$(( $(date +%s) - start ))
endstep

# ---------------------------------------------------------------- 4. checks
check_rc=1; smoke_rc=1
if [ "$install_rc" -eq 0 ]; then
  step "Install check (check_install.py --quick)"
  (cd "$APP" && .venv/bin/python check_install.py --quick) 2>&1 | tee "$LOG_DIR/check_install.log"
  check_rc=${PIPESTATUS[0]}
  endstep
  step "Smoke test (web app, API, admin login)"
  VX_ADMIN_EMAIL="$ADMIN_EMAIL" VX_API_URL="http://localhost:$API_PORT" VX_WEB_URL="http://localhost:$WEB_PORT" \
    VX_PUBLIC_API_URL="http://$HOST:$API_PORT" \
    "$APP/.venv/bin/python" "$SRC/deploy/dev/smoke_test.py" "$ROOT/supabase/docker/.env" 2>&1 | tee "$LOG_DIR/smoke.log"
  smoke_rc=${PIPESTATUS[0]}
  endstep
fi

docker ps --filter name=supabase- --filter name=vulnerix-frontend --format '{{.Names}}\t{{.Status}}' > "$LOG_DIR/containers.txt"

# ---------------------------------------------------------------- report
icon() { [ "$1" -eq 0 ] && echo "✅" || echo "❌"; }
{
  echo "| Check | Result |"
  echo "|---|---|"
  echo "| Fresh install (\`install.py\`, ${install_secs}s) | $(icon "$install_rc") |"
  if [ "$install_rc" -eq 0 ]; then
    echo "| Install check (\`check_install.py --quick\`) | $(icon "$check_rc") $(tail -n 1 "$LOG_DIR/check_install.log" | sed 's/^ *//') |"
    echo "| Smoke test (web app, API, admin login) | $(icon "$smoke_rc") $(tail -n 1 "$LOG_DIR/smoke.log" | sed 's/^ *//') |"
  fi
  echo
  echo "Web app: http://$HOST:$WEB_PORT  ·  API: http://$HOST:$API_PORT  ·  admin: \`$ADMIN_EMAIL\`"
  echo
  echo "<details><summary>Details</summary>"
  echo
  echo '```'
  if [ "$install_rc" -ne 0 ]; then
    echo "--- last 40 lines of the installer"; tail -n 40 "$LOG_DIR/install.log"
  else
    grep -E '^\s+(FAIL|WARN)' "$LOG_DIR/check_install.log" || echo "check_install: no FAIL or WARN lines"
    echo; grep -E '^\s+(FAIL|PASS)' "$LOG_DIR/smoke.log" || true
  fi
  echo; echo "--- containers"; cat "$LOG_DIR/containers.txt"
  echo '```'
  echo "</details>"
} > "$REPORT"

[ "$install_rc" -eq 0 ] && [ "$check_rc" -eq 0 ] && [ "$smoke_rc" -eq 0 ]
