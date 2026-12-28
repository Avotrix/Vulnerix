#!/bin/bash
# Vulnerix Agent for Linux - installer and uninstaller.
#
#   Install:    curl -fsSL "__VX_URL__/api/agent/v1/install-linux" | sudo bash -s -- <ENROLLMENT_TOKEN>
#   Uninstall:  curl -fsSL "__VX_URL__/api/agent/v1/install-linux" | sudo bash -s uninstall
#          or:  sudo /opt/vulnerix/agent/uninstall.sh
#
# Needs root, systemd, curl and openssl. Works on amd64 and arm64 (Ubuntu, Debian, RHEL, Rocky, Alma,
# CentOS Stream, Fedora, Amazon Linux, openSUSE/SLES, Arch). Safe to run again: a reinstall keeps the same
# asset in Vulnerix.

VX_URL="${VX_URL:-__VX_URL__}"
VX_URL="${VX_URL%/}"
ARG="${1:-}"
R="${VX_ROOT:-}"                       # test sandbox prefix; empty on a real machine
UNIT_NAME="vulnerix-agent.service"
BIN_DIR="$R/opt/vulnerix/agent"
BIN="$BIN_DIR/VulnerixAgent"
DATA_DIR="$R/etc/vulnerix/agent"
LOG_DIR="$R/var/log/vulnerix"
AGENT_LOG="$LOG_DIR/agent.log"
UNIT="$R/etc/systemd/system/$UNIT_NAME"
RES="$LOG_DIR/install-result.txt"
TMPD="$(mktemp -d /tmp/vulnerix-install.XXXXXX)"
STEP="start"
VX_TOKEN=""

# ---- uninstall (pure shell: works even when the agent binary is missing or broken) ----
write_uninstaller() {
  cat > "$1" <<'UNEOF'
#!/bin/bash
# Vulnerix Agent for Linux - uninstaller.   sudo /opt/vulnerix/agent/uninstall.sh
R="${VX_ROOT:-}"
if [ "$(id -u)" -ne 0 ]; then echo "Administrator rights are needed. Run:   sudo $0"; exit 1; fi
systemctl disable --now vulnerix-agent.service >/dev/null 2>&1
pkill -f "$R/opt/vulnerix/agent/VulnerixAgent --service" >/dev/null 2>&1
rm -f "$R/etc/systemd/system/vulnerix-agent.service"
systemctl daemon-reload >/dev/null 2>&1
rm -rf "$R/opt/vulnerix" "$R/etc/vulnerix" "$R/var/log/vulnerix"
echo "Vulnerix Agent removed from this machine."
echo "To remove it from Vulnerix as well, open Assets > this machine > Retire agent."
UNEOF
  chmod 755 "$1"
}

if [ "$ARG" = "uninstall" ]; then
  [ "$(id -u)" -eq 0 ] || { echo "Administrator rights are needed. Run the command with sudo."; exit 1; }
  write_uninstaller "$TMPD/uninstall.sh"
  bash "$TMPD/uninstall.sh"; rc=$?
  rm -rf "$TMPD"; exit $rc
fi

VX_TOKEN="$ARG"
mkdir -p "$LOG_DIR" 2>/dev/null
: > "$RES" 2>/dev/null
mask() { sed -E 's/(vx_(enr|agt)_)[A-Za-z0-9_-]+/\1***/g'; }
say() { echo "$*"; echo "$*" | mask >> "$RES"; }

json_escape() {
  printf '%s' "$1" | sed -e 's/\\/\\\\/g' -e 's/"/\\"/g' -e 's/\t/ /g' | awk 'BEGIN { ORS = "\\n" } { print }' | sed -e 's/\\n$//'
}

os_name() { (. /etc/os-release 2>/dev/null; echo "${PRETTY_NAME:-Linux}"); }

# send_report RESULT STEP: shown in Vulnerix under Admin > Agent & install logs. Token is masked in details.
send_report() {
  case "$VX_TOKEN" in vx_enr_*) ;; *) return 0 ;; esac
  curl -fsS -m 15 -X POST "$VX_URL/api/agent/v1/install-report" -H "Authorization: Bearer $VX_TOKEN" -H "Content-Type: application/json" \
    -d "{\"hostname\":\"$(json_escape "$(hostname)")\",\"user\":\"$(json_escape "${SUDO_USER:-root}")\",\"result\":\"$1\",\"step\":\"$(json_escape "$2")\",\"msiexecCode\":\"-\",\"os\":\"$(json_escape "$(os_name) $(uname -m)")\",\"details\":\"$(json_escape "$(tail -n 40 "$RES" 2>/dev/null)")\"}" \
    >/dev/null 2>&1
}

# make_report: diagnostics without secrets, saved next to the logs.
make_report() {
  local d="$TMPD/report" name
  name="vulnerix-linux-report-$(hostname -s 2>/dev/null || echo host)-$(date +%Y%m%d-%H%M%S)"
  mkdir -p "$d"
  cp "$RES" "$d/install-result.txt" 2>/dev/null
  { cat /etc/os-release; uname -a; id; date; } > "$d/system.txt" 2>&1
  systemctl status "$UNIT_NAME" --no-pager > "$d/service.txt" 2>&1
  journalctl -u "$UNIT_NAME" -n 200 --no-pager 2>/dev/null | mask > "$d/journal.txt"
  tail -n 500 "$AGENT_LOG" 2>/dev/null | mask > "$d/agent.log"
  ls -la "$BIN_DIR" "$DATA_DIR" > "$d/files.txt" 2>&1
  [ -x "$BIN" ] && timeout 60 "$BIN" --self-test 2>&1 | mask > "$d/self-test.txt"
  ip -br addr > "$d/network.txt" 2>&1; ip route >> "$d/network.txt" 2>&1
  curl -s -o /dev/null -w "portal HTTP %{http_code} in %{time_total}s\n" -m 10 -X POST "$VX_URL/api/agent/v1/heartbeat" -d '{}' > "$d/portal-check.txt" 2>&1
  tar -czf "$LOG_DIR/$name.tar.gz" -C "$TMPD" report 2>/dev/null && chmod 600 "$LOG_DIR/$name.tar.gz" && \
    say "A report for Vulnerix support was saved to: $LOG_DIR/$name.tar.gz"
}

fail() {
  say "FAILED: $1"
  send_report FAILED "$STEP"
  [ "$(id -u)" -eq 0 ] && make_report
  rm -rf "$TMPD"
  exit 1
}

verify_agent() { # file version sha256 signature
  local got
  got="$(sha256sum "$1" | awk '{print $1}')"
  [ "$got" = "$3" ] || { say "checksum mismatch (got ${got:0:12}...)"; return 1; }
  # A server that published the agent from the release package has no signature: the checksum is the check.
  [ -n "$4" ] || { say "OK: agent $2 verified (checksum)"; return 0; }
  printf '%s\n%s' "$2" "$3" > "$TMPD/signed.txt"
  printf '%s' "$4" | base64 -d > "$TMPD/signature.bin" 2>/dev/null || { say "release signature missing or unreadable"; return 1; }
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
  openssl dgst -sha256 -verify "$TMPD/release.pem" -signature "$TMPD/signature.bin" "$TMPD/signed.txt" >/dev/null 2>&1 ||
    { say "the Vulnerix release signature is not valid"; return 1; }
  say "OK: agent $2 verified (checksum and Vulnerix signature)"
}

say "Vulnerix Agent for Linux - install - $(date) - $(hostname) - $(os_name)"

STEP="checks"
[ "$(id -u)" -eq 0 ] || { echo "FAILED: administrator rights are needed. Run the command with sudo."; rm -rf "$TMPD"; exit 1; }
echo "$VX_TOKEN" | grep -Eq '^vx_enr_[A-Za-z0-9_-]+$' || fail "the enrollment token is missing or not valid. Copy the command again from Vulnerix (Assets > Add Asset > Linux)."
echo "$VX_URL" | grep -Eq '^https?://[A-Za-z0-9._:/%-]+$' || fail "the Vulnerix server URL is not valid: $VX_URL"
[ -d /run/systemd/system ] || fail "systemd is not running on this machine. Vulnerix Agent needs systemd."
for c in curl openssl sha256sum base64; do
  command -v "$c" >/dev/null 2>&1 || fail "'$c' is not installed. Install it (e.g. apt-get install $c, dnf install $c, zypper install $c) and run the command again."
done
case "$(uname -m)" in x86_64|amd64) ARCH=amd64 ;; aarch64|arm64) ARCH=arm64 ;; *) fail "CPU type $(uname -m) is not supported (amd64 and arm64 only)." ;; esac
case "$VX_URL" in http://*) ALLOW_HTTP=true ;; *) ALLOW_HTTP=false ;; esac
say "OK: $(os_name), $ARCH, systemd"

STEP="download"
echo "[1/5] Downloading the agent from Vulnerix..."
if [ -n "${VX_LOCAL_BIN:-}" ]; then   # tests only: a local build, still checked against VX_SHA256/VX_SIGNATURE
  cp "$VX_LOCAL_BIN" "$TMPD/VulnerixAgent"; V="$VX_VERSION"; S="$VX_SHA256"; G="$VX_SIGNATURE"
else
  H="$TMPD/headers.txt"
  CODE="$(curl -sS -m 600 -D "$H" -o "$TMPD/VulnerixAgent" -w '%{http_code}' -X POST "$VX_URL/api/agent/v1/installer" \
    -H "Authorization: Bearer $VX_TOKEN" -H "Content-Type: application/json" -d "{\"platform\":\"linux\",\"arch\":\"$ARCH\"}")"
  case "$CODE" in
    200) ;;
    401|404) fail "Vulnerix refused the download (HTTP $CODE): the token is not valid, expired or revoked." ;;
    *) fail "could not download the agent from $VX_URL (HTTP ${CODE:-none}). Is the server reachable from this machine?" ;;
  esac
  hdr() { grep -i "^$1:" "$H" | tail -1 | cut -d: -f2- | tr -d ' \r'; }
  V="$(hdr x-vulnerix-version)"; S="$(hdr x-vulnerix-sha256)"; G="$(hdr x-vulnerix-signature)"
fi
[ -n "$V" ] && [ -n "$S" ] || fail "the download had no version or checksum."
verify_agent "$TMPD/VulnerixAgent" "$V" "$S" "$G" || fail "the agent file failed its integrity check."
chmod 755 "$TMPD/VulnerixAgent"
GOT="$("$TMPD/VulnerixAgent" --version 2>&1)"
[ "$GOT" = "$V" ] || fail "the agent cannot run on this machine (output: ${GOT:-none})."

STEP="remove previous agent"
echo "[2/5] Removing any previous Vulnerix agent..."
systemctl stop "$UNIT_NAME" >/dev/null 2>&1
pkill -f "$BIN --service" >/dev/null 2>&1
rm -f "$DATA_DIR/state.json" "$DATA_DIR/config.json" "$DATA_DIR/agent.lock"   # machine-id is kept
say "OK: previous agent (if any) stopped, old identity cleared"

STEP="install files"
echo "[3/5] Installing the agent..."
mkdir -p "$BIN_DIR" "$DATA_DIR" "$LOG_DIR" "$(dirname "$UNIT")" || fail "could not create the agent folders"
chmod 700 "$DATA_DIR"; chmod 755 "$LOG_DIR"
{ cp -f "$TMPD/VulnerixAgent" "$BIN.new" && chmod 755 "$BIN.new" && mv -f "$BIN.new" "$BIN"; } || fail "could not copy the agent to $BIN_DIR"
( umask 077; printf '{\n  "serverUrl": "%s",\n  "enrollToken": "%s",\n  "allowInsecureHttp": %s\n}\n' "$VX_URL" "$VX_TOKEN" "$ALLOW_HTTP" > "$DATA_DIR/config.json" ) ||
  fail "could not write the agent settings"
write_uninstaller "$BIN_DIR/uninstall.sh"
ENVLINE=""; [ -n "$R" ] && ENVLINE="Environment=VX_ROOT=$R"
cat > "$UNIT" <<EOF
[Unit]
Description=Vulnerix Agent
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
ExecStart=$BIN --service
Restart=always
RestartSec=30
$ENVLINE

[Install]
WantedBy=multi-user.target
EOF
chmod 644 "$UNIT"
say "OK: agent $V installed in $BIN_DIR"

STEP="start service"
echo "[4/5] Starting the Vulnerix Agent service..."
LOG_LINES=0; [ -f "$AGENT_LOG" ] && LOG_LINES="$(wc -l < "$AGENT_LOG" | tr -d ' ')"
systemctl daemon-reload >/dev/null 2>&1
OUT="$(systemctl enable --now "$UNIT_NAME" 2>&1)" || fail "systemd could not start the service: $OUT"
i=0; while ! systemctl is-active --quiet "$UNIT_NAME" && [ $i -lt 45 ]; do sleep 1; i=$((i + 1)); done
if ! systemctl is-active --quiet "$UNIT_NAME"; then
  journalctl -u "$UNIT_NAME" -n 20 --no-pager 2>/dev/null | mask >> "$RES"
  fail "the Vulnerix Agent service is not running (see: journalctl -u $UNIT_NAME)."
fi
say "OK: Vulnerix Agent service is running"

STEP="registration"
echo "[5/5] Waiting for this machine to register with Vulnerix (up to 2 minutes)..."
ENR=1; i=0
while [ $i -lt 24 ]; do
  sleep 5; i=$((i + 1))
  NEW="$(tail -n +"$((LOG_LINES + 1))" "$AGENT_LOG" 2>/dev/null)"
  if echo "$NEW" | grep -q "Enrolled with"; then ENR=0; break; fi
  if echo "$NEW" | grep -Eq "rejected|not enrolled|No portal URL|must use https|retired"; then ENR=2; break; fi
done
INV=""
if [ $ENR = 0 ]; then
  echo "      Registered. Waiting for the first inventory (up to 3 minutes)..."
  i=0
  while [ $i -lt 36 ]; do
    INV="$(tail -n +"$((LOG_LINES + 1))" "$AGENT_LOG" 2>/dev/null | grep "Inventory uploaded" | tail -n 1)"
    [ -n "$INV" ] && break
    sleep 5; i=$((i + 1))
  done
fi
{ echo "--- agent log ---"; tail -n +"$((LOG_LINES + 1))" "$AGENT_LOG" 2>/dev/null | tail -n 15; } | mask >> "$RES"

UNINST="Uninstall later with:  sudo $BIN_DIR/uninstall.sh
   or:  curl -fsSL \"$VX_URL/api/agent/v1/install-linux\" | sudo bash -s uninstall"
if [ $ENR = 0 ]; then
  if [ -n "$INV" ]; then say "OK: ${INV#* INFO }"; else say "NOTE: the first inventory is still being collected; it appears in Vulnerix within a few minutes."; fi
  say "SUCCESS: agent installed and registered. This machine will appear under Assets in Vulnerix."
  echo "$UNINST"
  send_report SUCCESS "registered"
  rm -rf "$TMPD"; exit 0
elif [ $ENR = 2 ]; then
  say "FAILED: Vulnerix rejected the agent - is the token valid, not expired or revoked?"
  send_report FAILED "registration rejected"
else
  say "NOT CONFIRMED: installed, but registration was not seen within 2 minutes. Check that this machine can reach $VX_URL."
  send_report NOT_CONFIRMED "registration timeout"
fi
echo "$UNINST"
make_report
rm -rf "$TMPD"
exit 1
