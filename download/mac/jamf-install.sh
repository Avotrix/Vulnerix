#!/bin/bash
# Vulnerix Agent for macOS - Jamf Pro / MDM installer (downloads the latest Mac agent from Vulnerix)
#
#   Open Terminal, go to this folder and run:    sudo bash install.sh
#
# Installs the agent as a background service (launchd), registers this Mac with Vulnerix and reports the
# result to Vulnerix. Works on macOS 12 Monterey and later, Apple Silicon and Intel. Safe to run again:
# a re-install keeps the same asset (and its history) in Vulnerix.

VX_TOKEN="__VX_TOKEN__"
VX_URL="__VX_URL__"
VX_VERSION="__VX_VERSION__"
VX_SHA256="__VX_SHA256__"
VX_SIGNATURE="__VX_SIGNATURE__"
VX_MODE="jamf"
# Jamf Pro script parameters: 4 = enrollment token, 5 = Vulnerix server URL (optional, override the values above)
VX_TOKEN="${4:-$VX_TOKEN}"
VX_URL="${5:-$VX_URL}"
VX_URL="${VX_URL%/}"

LABEL="com.vulnerix.agent"
R="${VX_ROOT:-}"                     # test sandbox prefix; empty on a real Mac
DIR="$(cd "$(dirname "$0")" 2>/dev/null && pwd)"
BIN_DIR="$R/Library/Vulnerix/Agent"
BIN="$BIN_DIR/VulnerixAgent"
DATA_DIR="$R/Library/Application Support/Vulnerix/Agent"
LOG_DIR="$R/Library/Logs/Vulnerix"
AGENT_LOG="$LOG_DIR/agent.log"
PLIST="$R/Library/LaunchDaemons/$LABEL.plist"
SRC="$DIR/VulnerixAgent"
RUN_USER="${SUDO_USER:-${USER:-root}}"
TMPD="$(mktemp -d /tmp/vulnerix-install.XXXXXX)"
REPORT_ZIP=""
STEP="start"
if [ "$VX_MODE" = "jamf" ] || [ ! -w "$DIR" ]; then RES_DIR="$LOG_DIR"; else RES_DIR="$DIR"; fi
mkdir -p "$RES_DIR" 2>/dev/null
RES="$RES_DIR/vulnerix-install-result.txt"

say() { echo "$*"; echo "$*" >> "$RES"; }

# run_timeout SECONDS command...  (macOS has no "timeout" command)
run_timeout() {
  local t="$1"; shift
  "$@" & local pid=$!
  ( sleep "$t"; kill "$pid" 2>/dev/null ) >/dev/null 2>&1 & local w=$!
  wait "$pid" 2>/dev/null; local rc=$?
  kill "$w" 2>/dev/null; wait "$w" 2>/dev/null
  return $rc
}

json_escape() {
  printf '%s' "$1" | sed -e 's/\\/\\\\/g' -e 's/"/\\"/g' -e 's/	/ /g' | awk 'BEGIN { ORS = "\\n" } { print }' | sed -e 's/\\n$//'
}

computer_name() { scutil --get ComputerName 2>/dev/null || hostname; }

# send_report RESULT STEP: tell Vulnerix how the install went (shown in Admin > Agent & install logs).
send_report() {
  local result="$1" step="$2" agent=""
  case "$VX_TOKEN" in vx_enr_*) ;; *) return 0 ;; esac
  if [ -x "$BIN" ] && "$BIN" --version >/dev/null 2>&1; then agent="$BIN"
  elif [ -x "$SRC" ] && "$SRC" --version >/dev/null 2>&1; then agent="$SRC"; fi
  if [ -n "$agent" ]; then
    run_timeout 30 "$agent" --report-install --url "$VX_URL" --token "$VX_TOKEN" --result "$result" --step "$step" --details-file "$RES" >/dev/null 2>&1 && return 0
  fi
  curl -fsS -m 15 -X POST "$VX_URL/api/agent/v1/install-report" -H "Authorization: Bearer $VX_TOKEN" -H "Content-Type: application/json" \
    -d "{\"hostname\":\"$(json_escape "$(computer_name)")\",\"user\":\"$(json_escape "$RUN_USER")\",\"result\":\"$result\",\"step\":\"$(json_escape "$step")\",\"msiexecCode\":\"-\",\"os\":\"macOS $(sw_vers -productVersion 2>/dev/null)\",\"details\":\"$(json_escape "$(tail -n 40 "$RES" 2>/dev/null)")\"}" \
    >/dev/null 2>&1
}

# make_report: diagnostics for Vulnerix support, saved as a zip on the Desktop. Never contains the agent
# secret; the enrollment token is masked.
make_report() {
  local host name d home dest
  host="$(scutil --get LocalHostName 2>/dev/null || hostname -s)"
  name="vulnerix-mac-report-$host-$(date +%Y%m%d-%H%M%S)"
  d="$TMPD/$name"; mkdir -p "$d"
  sed -E 's/vx_enr_[A-Za-z0-9_-]+/vx_enr_***/g' "$RES" > "$d/install-result.txt" 2>/dev/null
  { sw_vers; uname -a; echo "hw.optional.arm64=$(sysctl -n hw.optional.arm64 2>/dev/null)"; id; date; } > "$d/system.txt" 2>&1
  launchctl print "system/$LABEL" > "$d/launchctl.txt" 2>&1
  tail -n 500 "$AGENT_LOG" > "$d/agent.log" 2>/dev/null
  tail -n 200 "$LOG_DIR/agent.err.log" > "$d/agent.err.log" 2>/dev/null
  tail -n 200 "$LOG_DIR/agent.out.log" > "$d/agent.out.log" 2>/dev/null
  ls -la "$BIN_DIR" "$DATA_DIR" "$PLIST" > "$d/files.txt" 2>&1
  for f in "$BIN" "$SRC"; do
    [ -e "$f" ] || continue
    echo "== $f"; codesign -dv --verbose=2 "$f" 2>&1; xattr -l "$f" 2>&1; shasum -a 256 "$f" 2>&1
  done > "$d/binary.txt" 2>&1
  [ -f "$DATA_DIR/config.json" ] && sed -E 's/vx_enr_[A-Za-z0-9_-]+/vx_enr_***/g' "$DATA_DIR/config.json" > "$d/config.json"
  if [ -x "$BIN" ]; then
    run_timeout 60 "$BIN" --self-test > "$d/self-test.txt" 2>&1
    run_timeout 240 "$BIN" --print-inventory > "$d/inventory.json" 2>&1
  fi
  netstat -rn -f inet > "$d/routes.txt" 2>&1
  networksetup -listallhardwareports > "$d/network-ports.txt" 2>&1
  curl -s -o /dev/null -w "portal HTTP %{http_code} in %{time_total}s\n" -m 10 -X POST "$VX_URL/api/agent/v1/heartbeat" \
    -H "Content-Type: application/json" -d '{}' > "$d/portal-check.txt" 2>&1
  home="$(dscl . -read "/Users/$RUN_USER" NFSHomeDirectory 2>/dev/null | awk '{print $2}')"
  dest="$home/Desktop"; [ -d "$dest" ] || dest="$RES_DIR"
  if ditto -c -k --keepParent "$d" "$dest/$name.zip" 2>/dev/null || (cd "$TMPD" && zip -qr "$dest/$name.zip" "$name"); then
    chown "$RUN_USER" "$dest/$name.zip" 2>/dev/null
    REPORT_ZIP="$dest/$name.zip"
  fi
}

cleanup() {
  rm -rf "$TMPD"
  [ -n "${SUDO_USER:-}" ] && chown "$SUDO_USER" "$RES" 2>/dev/null
}

fail() {
  say "FAILED: $1"
  send_report FAILED "$STEP"
  if [ "$(id -u)" -eq 0 ]; then
    make_report
    [ -n "$REPORT_ZIP" ] && say "A report for Vulnerix support was saved to: $REPORT_ZIP"
  fi
  cleanup
  exit 1
}

# verify_agent FILE: SHA-256 and the Vulnerix release signature (checked with macOS's own openssl).
verify_agent() {
  local f="$1" got
  case "$VX_SHA256" in __VX_*|"") say "NOTE: no checksum available to verify the agent"; return 0 ;; esac
  got="$(shasum -a 256 "$f" 2>/dev/null | awk '{print $1}')"
  if [ "$got" != "$VX_SHA256" ]; then say "checksum mismatch (got $got)"; return 1; fi
  case "$VX_SIGNATURE" in __VX_*|"") say "OK: agent checksum verified"; return 0 ;; esac
  printf '%s\n%s' "$VX_VERSION" "$VX_SHA256" > "$TMPD/signed.txt"
  printf '%s' "$VX_SIGNATURE" | base64 --decode > "$TMPD/signature.bin" 2>/dev/null ||
    printf '%s' "$VX_SIGNATURE" | base64 -D > "$TMPD/signature.bin" 2>/dev/null
  cat > "$TMPD/release.pem" <<'PEM'
-----BEGIN PUBLIC KEY-----
MIIBojANBgkqhkiG9w0BAQEFAAOCAY8AMIIBigKCAYEAr4Q+PsdpD2yXBoFmUCAf
Ls/J27J9X6tOrqtmBfKsdmnbSNgyBN2c6q13EVanIhc6uUBnRKWUUtXguOki1RKW
zxVVRgd+LQ/YpzaWMHFmp9CTbMOPBWuKxZYOr6A9ACokMaRBxkaO0w3+VYIr9fmN
xtfC++zFnZws6Qzn0noi4hBBOflv2iwHD36sng0oMJLKGBlZ87IK8zKPQakzBEtd
6d1imF3jy0prmW+RLCf3r1vAmkOGDDpoFu9GwPamfr9VRPi1SgWu1om+8QHS2nyZ
T2j2V1P5nu2nFhvRgFO6sWdRum/2r1KOLgxQW0MW8nOmKuLzSIkERu0KwB2lHN7e
9H7+bn7NMLW3ssmGAjMT+uK6TobqPtEOBKaH6pJ5/MBZd0ycv6AMtxGSK63xItZz
Y4ny1ktM/Xea/tYKI5lgwuCYJPK7MvzhLyR6RxVNnzuM5qSiN7b3sRD1SPEhOUbX
/8PVFPKQAS0uvv068dZ2CNFZ9rvarAqArB/U7DxFwBVRAgMBAAE=
-----END PUBLIC KEY-----
PEM
  if ! openssl dgst -sha256 -verify "$TMPD/release.pem" -signature "$TMPD/signature.bin" "$TMPD/signed.txt" >/dev/null 2>&1; then
    say "the Vulnerix release signature is not valid"; return 1
  fi
  say "OK: agent $VX_VERSION verified (checksum and Vulnerix signature)"
}

# download_agent: Jamf / no bundled file - fetch the latest Mac agent from Vulnerix with the enrollment token.
download_agent() {
  local h="$TMPD/headers.txt"
  curl -fsS -m 600 -D "$h" -o "$TMPD/VulnerixAgent" -X POST "$VX_URL/api/agent/v1/installer" \
    -H "Authorization: Bearer $VX_TOKEN" -H "Content-Type: application/json" -d '{"platform":"macos"}' || return 1
  VX_VERSION="$(grep -i '^x-vulnerix-version:' "$h" | tail -1 | cut -d: -f2- | tr -d ' \r')"
  VX_SHA256="$(grep -i '^x-vulnerix-sha256:' "$h" | tail -1 | cut -d: -f2- | tr -d ' \r')"
  VX_SIGNATURE="$(grep -i '^x-vulnerix-signature:' "$h" | tail -1 | cut -d: -f2- | tr -d ' \r')"
  [ -n "$VX_VERSION" ] && [ -n "$VX_SHA256" ] && [ -n "$VX_SIGNATURE" ]
}

: > "$RES"
say "Vulnerix Agent $VX_VERSION for macOS - install - $(date) - $(computer_name) - user $RUN_USER"
# files from a downloaded zip carry the quarantine flag; clear it so the agent in this folder can run
xattr -dr com.apple.quarantine "$DIR" 2>/dev/null

STEP="admin check"
if [ "$(id -u)" -ne 0 ]; then
  say "FAILED: administrator rights are needed. Run:   sudo bash install.sh"
  send_report FAILED "$STEP"; exit 1
fi

STEP="settings check"
echo "$VX_TOKEN" | grep -Eq '^vx_enr_[A-Za-z0-9_-]+$' || fail "the enrollment token is missing or not valid. Download the Mac package again from Vulnerix (Assets > Add Asset > Mac)."
echo "$VX_URL" | grep -Eq '^https?://[A-Za-z0-9._:/%-]+$' || fail "the Vulnerix server URL is not valid: $VX_URL"
case "$VX_URL" in http://*) ALLOW_HTTP=true ;; *) ALLOW_HTTP=false ;; esac

STEP="macOS version"
OSV="$(sw_vers -productVersion 2>/dev/null)"; MAJOR="${OSV%%.*}"
case "$MAJOR" in ''|*[!0-9]*) MAJOR=0 ;; esac
[ "$MAJOR" -ge 12 ] || fail "macOS ${OSV:-unknown} is not supported. Vulnerix Agent needs macOS 12 Monterey or later."
say "OK: macOS $OSV ($(uname -m))"

STEP="agent file"
if [ ! -f "$SRC" ]; then
  if [ "$VX_MODE" = "jamf" ]; then
    echo "Downloading the agent from Vulnerix..."
    download_agent || fail "could not download the agent from $VX_URL (is the server reachable, is the token valid?)"
    SRC="$TMPD/VulnerixAgent"
  else
    fail "VulnerixAgent was not found in $DIR. Extract the whole zip first."
  fi
fi
verify_agent "$SRC" || fail "the agent file failed its integrity check. Download the package again from Vulnerix."

STEP="agent check"
chmod 755 "$SRC" 2>/dev/null
xattr -c "$SRC" 2>/dev/null
V="$(run_timeout 20 "$SRC" --version 2>&1)"
if [ "$V" != "$VX_VERSION" ]; then
  # macOS refused to run it (code signature): sign it locally (ad-hoc) and try again
  codesign --force --sign - "$SRC" >/dev/null 2>&1
  V="$(run_timeout 20 "$SRC" --version 2>&1)"
fi
[ "$V" = "$VX_VERSION" ] || fail "the agent cannot run on this Mac (output: ${V:-none})."

STEP="remove previous agent"
echo "[1/5] Removing any previous Vulnerix agent..."
launchctl bootout "system/$LABEL" >/dev/null 2>&1
i=0; while launchctl print "system/$LABEL" >/dev/null 2>&1 && [ $i -lt 15 ]; do sleep 1; i=$((i + 1)); done
pkill -f "$BIN --service" >/dev/null 2>&1
rm -f "$DATA_DIR/state.json" "$DATA_DIR/config.json" "$DATA_DIR/agent.lock"
say "OK: previous agent (if any) removed, old identity cleared"

STEP="install files"
echo "[2/5] Installing the agent..."
mkdir -p "$BIN_DIR" "$LOG_DIR" "$DATA_DIR" "$(dirname "$PLIST")" || fail "could not create the agent folders"
{ cp -f "$SRC" "$BIN.new" && mv -f "$BIN.new" "$BIN"; } || fail "could not copy the agent to $BIN_DIR"
chown root:wheel "$BIN" 2>/dev/null || chown root "$BIN" 2>/dev/null
chmod 755 "$BIN"
xattr -c "$BIN" 2>/dev/null
chmod 700 "$DATA_DIR"
( umask 077; printf '{\n  "serverUrl": "%s",\n  "enrollToken": "%s",\n  "allowInsecureHttp": %s\n}\n' "$VX_URL" "$VX_TOKEN" "$ALLOW_HTTP" > "$DATA_DIR/config.json" ) ||
  fail "could not write the agent settings"
chmod 600 "$DATA_DIR/config.json"
ENVBLOCK=""
[ -n "$R" ] && ENVBLOCK="<key>EnvironmentVariables</key><dict><key>VX_ROOT</key><string>$R</string></dict>"
cat > "$PLIST" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>$LABEL</string>
  <key>ProgramArguments</key>
  <array><string>$BIN</string><string>--service</string></array>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>ThrottleInterval</key><integer>30</integer>
  <key>ProcessType</key><string>Background</string>
  <key>StandardOutPath</key><string>$LOG_DIR/agent.out.log</string>
  <key>StandardErrorPath</key><string>$LOG_DIR/agent.err.log</string>
  $ENVBLOCK
</dict>
</plist>
EOF
chown root:wheel "$PLIST" 2>/dev/null || chown root "$PLIST" 2>/dev/null
chmod 644 "$PLIST"
say "OK: agent $VX_VERSION installed in $BIN_DIR"

STEP="start service"
echo "[3/5] Starting the Vulnerix Agent service..."
LOG_LINES=0; [ -f "$AGENT_LOG" ] && LOG_LINES="$(wc -l < "$AGENT_LOG" | tr -d ' ')"; [ -n "$LOG_LINES" ] || LOG_LINES=0
if ! OUT="$(launchctl bootstrap system "$PLIST" 2>&1)"; then
  launchctl bootout "system/$LABEL" >/dev/null 2>&1; sleep 2
  OUT="$(launchctl bootstrap system "$PLIST" 2>&1)" || fail "macOS could not load the service: $OUT"
fi
launchctl enable "system/$LABEL" >/dev/null 2>&1
launchctl kickstart "system/$LABEL" >/dev/null 2>&1
RUNNING=0; i=0
while [ $i -lt 20 ]; do
  if launchctl print "system/$LABEL" 2>/dev/null | grep -q "state = running"; then RUNNING=1; break; fi
  sleep 1; i=$((i + 1))
done
[ $RUNNING = 1 ] || fail "the Vulnerix Agent service is not running (see $LOG_DIR/agent.err.log)."
say "OK: Vulnerix Agent service is running"

STEP="registration"
echo "[4/5] Waiting for this Mac to register with Vulnerix (up to 2 minutes)..."
ENR=1; i=0
while [ $i -lt 24 ]; do
  sleep 5; i=$((i + 1))
  NEW="$(tail -n +"$((LOG_LINES + 1))" "$AGENT_LOG" 2>/dev/null)"
  if echo "$NEW" | grep -q "Enrolled with"; then ENR=0; break; fi
  if echo "$NEW" | grep -Eq "rejected|not enrolled|No portal URL|must use https|retired"; then ENR=2; break; fi
done

INV=""
if [ $ENR = 0 ]; then
  STEP="first inventory"
  echo "[5/5] Waiting for the first inventory (software, network, macOS updates) - up to 3 minutes..."
  i=0
  while [ $i -lt 36 ]; do
    sleep 5; i=$((i + 1))
    INV="$(tail -n +"$((LOG_LINES + 1))" "$AGENT_LOG" 2>/dev/null | grep "Inventory uploaded" | tail -n 1)"
    [ -n "$INV" ] && break
  done
fi

{ echo "--- agent log ---"; tail -n +"$((LOG_LINES + 1))" "$AGENT_LOG" 2>/dev/null | tail -n 15; } >> "$RES"
if [ $ENR = 0 ]; then
  if [ -n "$INV" ]; then say "OK: ${INV#* INFO }"; else say "NOTE: the first inventory is still being collected; it appears in Vulnerix within a few minutes."; fi
  say "SUCCESS: agent installed and registered. This Mac will appear under Assets in Vulnerix."
  send_report SUCCESS "registered"
  cleanup
  exit 0
elif [ $ENR = 2 ]; then
  say "FAILED: Vulnerix rejected the agent - is the token valid, not expired or revoked?"
  send_report FAILED "registration rejected"
else
  say "NOT CONFIRMED: installed, but registration was not seen within 2 minutes. Check that this Mac can reach $VX_URL (VPN?)."
  send_report NOT_CONFIRMED "registration timeout"
fi
make_report
[ -n "$REPORT_ZIP" ] && say "A report for Vulnerix support was saved to: $REPORT_ZIP"
cleanup
exit 1
