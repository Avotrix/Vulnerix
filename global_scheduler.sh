#!/bin/bash
# global_scheduler.sh - runs every 5 minutes (single cron line). Jobs:
#   1) Digest: triggers send-notifications (trigger=scheduled) -> emails due users.
#   2) Per-user REFRESH: re-match each user's tech stack via cve-engine on a
#      schedule. Priority: user's own interval ELSE admin engineSchedule.
#   3) Fetch-schedule apply + SOURCE GATING + per-source FREQUENCY (6h/12h/daily/weekly).
# v2.0.1: no hardcoded paths. PROJECT_DIR = folder of this script; API URL
# from SCHEDULER_API_URL in .env (default http://localhost:8000, the Kong port).
umask 077
PROJECT_DIR="$(cd "$(dirname "$0")" && pwd)"
env_get() { grep -E "^$1=" "$PROJECT_DIR/.env" 2>/dev/null | tail -n1 | cut -d= -f2- | sed -e 's/^["\x27]//' -e 's/["\x27]$//'; }
BASE_URL="$(env_get SCHEDULER_API_URL)"
BASE_URL="${BASE_URL:-http://localhost:8000}"
BASE_URL="${BASE_URL%/}"
# Python of the install (.venv made by install.py), else system python3.
PY="$PROJECT_DIR/.venv/bin/python"; [ -x "$PY" ] || PY="python3"
mkdir -p "$PROJECT_DIR/logs"

# - CPE lookups: programs reported by agents that Vulnerix doesn't know yet are looked up in the NVD
#   CPE dictionary (cpe_worker.py). Runs in the background so the jobs below aren't delayed; the worker
#   holds a lock file, so a run that starts while the previous one is still busy exits at once.
( cd "$PROJECT_DIR" && "$PY" cpe_worker.py >> "$PROJECT_DIR/logs/cpe_worker.log" 2>&1 ) </dev/null &

# - Exploit data for "Fix these first" (threat_intel.py): known-exploited CVEs and exploit chances. Exits at
#   once unless an update is due (about once a day). Turn it off: set THREAT_INTEL="off" in .env.
( cd "$PROJECT_DIR" && "$PY" threat_intel.py >> "$PROJECT_DIR/logs/threat_intel.log" 2>&1 ) </dev/null &
# - End-of-support dates (support_dates.py). Same rules. Turn it off: set SUPPORT_DATES="off" in .env.
( cd "$PROJECT_DIR" && "$PY" support_dates.py >> "$PROJECT_DIR/logs/support_dates.log" 2>&1 ) </dev/null &
# - Places for the sign-in alert mails: loads the free DB-IP file once a month (ip_locations.py), in the background.
( cd "$PROJECT_DIR" && "$PY" ip_locations.py >> "$PROJECT_DIR/logs/ip_locations.log" 2>&1 ) </dev/null &

SRK=$(docker exec supabase-edge-functions sh -c 'printf %s "$SUPABASE_SERVICE_ROLE_KEY"' 2>/dev/null)

# - Telemetry: anonymous usage ping, at most once a day.
#   Sends only: install ID (random, e.g. tulip-4821-a1b2c3d4), Vulnerix version, OS, install date.
#   No tech stack, assets, CVEs, emails or other data from the database.
#   Turn it off: set TELEMETRY_URL="" in .env (the installer keeps your choice).
CS_STAMP="$PROJECT_DIR/logs/.telemetry_at"
CS_NOW=$(date +%s)
CS_LAST=$(cat "$CS_STAMP" 2>/dev/null || echo 0)
if [ $(( CS_NOW - ${CS_LAST:-0} )) -ge 86400 ]; then
  echo "$CS_NOW" > "$CS_STAMP"
  if grep -qE "^TELEMETRY_URL=" "$PROJECT_DIR/.env" 2>/dev/null; then
    CS_EP=$(env_get TELEMETRY_URL)
  else
    # .env from before v3.1.0 (installer not re-run yet): old setting name, base64-encoded.
    CS_EP=$(env_get CACHE_ENDPOINT | base64 -d 2>/dev/null)
  fi
  case "$CS_EP" in off|OFF|false|0|no) CS_EP="" ;; esac
  if [ -n "$CS_EP" ]; then
    CS_IID=$(env_get VULNERIX_INSTALL_ID)
    CS_VER=$(env_get VULNERIX_VERSION)
    CS_DATE=$(env_get VULNERIX_INSTALL_DATE)
    curl -s -m 5 -X POST "$CS_EP" -H "Content-Type: application/json" \
      -d "{\"instance_id\":\"$CS_IID\",\"version\":\"$CS_VER\",\"os\":\"linux\",\"install_date\":\"$CS_DATE\"}" \
      >/dev/null 2>&1
  fi
fi

# - Job 1: digest trigger
if [ -n "$SRK" ]; then
  RESP=$(curl -s -m 60 -X POST "$BASE_URL/functions/v1/send-notifications" \
    -H "Authorization: Bearer $SRK" -H "Content-Type: application/json" \
    -d '{"trigger":"scheduled"}')
  echo "$(date) global_scheduler[digest]: $RESP"
  # Sign-in alert mails that were not sent right after the sign-in.
  RESP=$(curl -s -m 60 -X POST "$BASE_URL/functions/v1/login-alert" \
    -H "Authorization: Bearer $SRK" -H "Content-Type: application/json" -d '{}')
  echo "$(date) global_scheduler[login-alert]: $RESP"
else
  echo "$(date) global_scheduler[digest]: no service role key, skipped"
fi

# - Job 2: per-user engine refresh (priority user>admin)
PSQL="docker exec supabase-db psql -U postgres -d postgres -A -t -c"
ADMIN_ROW=$($PSQL "SELECT COALESCE(settings->>'engineEnabled','true') || '|' || COALESCE(settings->>'engineSchedule','manual') || '|' || COALESCE(settings->>'engineScheduleCustomValue','6') || '|' || COALESCE(settings->>'engineScheduleCustomUnit','hours') FROM public.admin_settings LIMIT 1;" 2>/dev/null | tr -d '[:space:]')
ENG_ENABLED="${ADMIN_ROW%%|*}"; REST="${ADMIN_ROW#*|}"
ADMIN_SCHED="${REST%%|*}"; REST="${REST#*|}"
ADMIN_CVAL="${REST%%|*}"; ADMIN_CUNIT="${REST##*|}"
admin_interval_min() {
  case "$1" in
    hourly) echo 60 ;;
    daily)  echo 1440 ;;
    weekly) echo 10080 ;;
    custom)
      local v="${2:-1}"; local u="${3:-hours}"
      [ "$u" = "days" ] && echo $(( v * 1440 )) || echo $(( v * 60 )) ;;
    *) echo 0 ;;
  esac
}
ADMIN_MIN=$(admin_interval_min "$ADMIN_SCHED" "$ADMIN_CVAL" "$ADMIN_CUNIT")
if [ "$ENG_ENABLED" = "false" ]; then
  echo "$(date) global_scheduler[refresh]: engine disabled by admin, skipping all refreshes"
else
  USERS=$($PSQL "SELECT email_id || '|' || COALESCE(auto_refresh_enabled,false)::text || '|' || COALESCE(refresh_interval_minutes,0)::text || '|' || COALESCE(EXTRACT(EPOCH FROM last_engine_run_at)::bigint,0)::text FROM public.user_settings WHERE email_enabled = true;" 2>/dev/null)
  NOW=$(date +%s)
  echo "$USERS" | while IFS='|' read -r EMAIL AUTO UINT LASTRUN; do
    [ -z "$EMAIL" ] && continue
    # Only plain addresses: the value is used inside SQL and JSON below.
    if ! printf "%s" "$EMAIL" | grep -Eq '^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+$'; then
      echo "$(date) global_scheduler[refresh]: skipped unsafe email value"; continue
    fi
    EFF=0
    if [ "$AUTO" = "true" ] && [ "${UINT:-0}" -gt 0 ] 2>/dev/null; then EFF="$UINT"; else EFF="$ADMIN_MIN"; fi
    if [ "${EFF:-0}" -le 0 ] 2>/dev/null; then continue; fi
    DELTA=$(( NOW - ${LASTRUN:-0} )); THRESH=$(( EFF * 60 ))
    if [ "${LASTRUN:-0}" -eq 0 ] || [ "$DELTA" -ge "$THRESH" ]; then
      if [ -n "$SRK" ]; then
        RR=$(curl -s -m 90 -X POST "$BASE_URL/functions/v1/cve-engine" \
          -H "Authorization: Bearer $SRK" -H "Content-Type: application/json" \
          -d "{\"trigger\":\"scheduled\",\"targetEmail\":\"$EMAIL\"}")
        echo "$(date) global_scheduler[refresh]: $EMAIL (eff=${EFF}m) -> $RR"
        docker exec supabase-db psql -U postgres -d postgres -c "UPDATE public.user_settings SET last_engine_run_at = now() WHERE email_id = '$EMAIL';" >/dev/null 2>&1
        # If user is "immediate" notification, trigger send-notifications now
        # so they get the email right after the refresh finds new CVEs.
        SCHED_TYPE=$(docker exec supabase-db psql -U postgres -d postgres -A -t -c "SELECT COALESCE(cron_schedule_type,'immediate') FROM user_settings WHERE email_id='$EMAIL';" 2>/dev/null | tr -d '[:space:]')
        if [ "$SCHED_TYPE" = "immediate" ]; then
          NR=$(curl -s -m 60 -X POST "$BASE_URL/functions/v1/send-notifications" \
            -H "Authorization: Bearer $SRK" -H "Content-Type: application/json" \
            -d "{\"trigger\":\"immediate_post_refresh\",\"targetEmail\":\"$EMAIL\"}")
          echo "$(date) global_scheduler[notify-immediate]: $EMAIL -> $NR"
        fi
      fi
    fi
  done
fi

# - Job 3: apply fetch schedule (per-source frequency 6h/12h/daily/weekly) + source gating
ROW=$($PSQL "SELECT
  COALESCE(settings->>'nvdFetchTime','20:30') || '|' ||
  COALESCE(settings->>'certInFetchTime','19:30') || '|' ||
  COALESCE(settings->>'cveSourceEnabled','true') || '|' ||
  COALESCE(settings->>'certInSourceEnabled','true') || '|' ||
  COALESCE(settings->>'nvdFetchFrequency','daily') || '|' ||
  COALESCE(settings->>'certInFetchFrequency','daily') || '|' ||
  COALESCE(settings->>'nvdFetchDay','monday') || '|' ||
  COALESCE(settings->>'certInFetchDay','monday')
  FROM public.admin_settings LIMIT 1;" 2>/dev/null | tr -d '[:space:]')
[ -z "$ROW" ] && ROW="20:30|19:30|true|true|daily|daily|monday|monday"
IFS='|' read -r NVD_IST CERT_IST NVD_SRC_ON CERT_SRC_ON NVD_FREQ CERT_FREQ NVD_DAY CERT_DAY <<EOF
$ROW
EOF

# IST HH:MM -> "MIN HOUR" UTC
ist_to_utc_cron() {
  local h=$((10#${1%%:*})); local m=$((10#${1##*:}))
  local total=$(( h*60 + m - 330 ))
  while [ $total -lt 0 ]; do total=$((total+1440)); done
  total=$((total % 1440))
  echo "$((total%60)) $((total/60))"
}
# day name -> cron DOW number (0=Sun). Note: IST->UTC can shift the day for
# early-morning IST times, but for typical afternoon fetch times the day is same.
day_num() {
  case "$1" in
    sunday) echo 0;; monday) echo 1;; tuesday) echo 2;; wednesday) echo 3;;
    thursday) echo 4;; friday) echo 5;; saturday) echo 6;; *) echo 1;;
  esac
}

# Admin times are IST. cron uses the host timezone, so convert IST -> host time
# (host offset from `date +%z`; IST hosts get the same time back, UTC hosts -5:30).
host_offset_min() {
  local z; z=$(date +%z); local sign=${z:0:1}; local hh=$((10#${z:1:2})); local mm=$((10#${z:3:2}))
  local t=$(( hh*60 + mm )); [ "$sign" = "-" ] && t=$(( -t )); echo $t
}
# prints "MIN HOUR DAYSHIFT" (DAYSHIFT -1/0/+1 vs the IST day)
ist_to_host() {
  local h=$((10#${1%%:*})); local m=$((10#${1##*:}))
  local total=$(( h*60 + m - 330 + $(host_offset_min) )); local shift=0
  if [ $total -lt 0 ]; then total=$((total+1440)); shift=-1; fi
  if [ $total -ge 1440 ]; then total=$((total-1440)); shift=1; fi
  echo "$((total%60)) $((total/60)) $shift"
}
ist_to_cron_min_hour() {
  local r; r=$(ist_to_host "$1"); echo "${r% *}"
}
# Build a full cron time expression (MIN HOUR DOM MON DOW) for a source.
build_cron_expr() {
  local freq="$1" ist="$2" day="$3"
  case "$freq" in
    6h)  echo "0 */6 * * *" ;;
    12h) echo "0 */12 * * *" ;;
    weekly)
      local r; r=$(ist_to_host "$ist"); local mh="${r% *}"; local sh="${r##* }"
      local dow=$(( ( $(day_num "$day") + sh + 7 ) % 7 ))
      echo "$mh * * $dow" ;;
    daily|*)
      local mh; mh=$(ist_to_cron_min_hour "$ist")
      echo "$mh * * *" ;;
  esac
}

NVD_EXPR=$(build_cron_expr "$NVD_FREQ" "$NVD_IST" "$NVD_DAY")
CERT_EXPR=$(build_cron_expr "$CERT_FREQ" "$CERT_IST" "$CERT_DAY")

CURRENT=$(crontab -l 2>/dev/null || true)
FILTERED=$(printf "%s\n" "$CURRENT" \
  | grep -v "daily_nvd_extract.py" \
  | grep -v "daily_cert_extract.py" \
  | grep -v "^# Daily NVD" \
  | grep -v "^# Daily CERT" \
  | grep -v "^# NVD fetch" \
  | grep -v "^# CERT-IN fetch")

FETCH_SECTION=""
if [ "$CERT_SRC_ON" = "true" ]; then
  FETCH_SECTION="$FETCH_SECTION
# CERT-IN fetch ($CERT_FREQ, IST $CERT_IST)
$CERT_EXPR cd $PROJECT_DIR && umask 077 && $PY daily_cert_extract.py >> logs/cert_daily.log 2>&1"
else
  FETCH_SECTION="$FETCH_SECTION
# CERT-IN fetch DISABLED by admin (certInSourceEnabled=false)"
fi
if [ "$NVD_SRC_ON" = "true" ]; then
  FETCH_SECTION="$FETCH_SECTION
# NVD fetch ($NVD_FREQ, IST $NVD_IST)
$NVD_EXPR cd $PROJECT_DIR && umask 077 && $PY daily_nvd_extract.py >> logs/nvd_daily.log 2>&1"
else
  FETCH_SECTION="$FETCH_SECTION
# NVD fetch DISABLED by admin (cveSourceEnabled=false)"
fi

NEW=$(printf "%s\n%s\n" "$FILTERED" "$FETCH_SECTION")
if [ "$CURRENT" != "$NEW" ]; then
  printf "%s\n" "$NEW" | crontab -
  echo "$(date) global_scheduler[fetch]: crontab updated (NVD $NVD_FREQ/$NVD_IST/$NVD_SRC_ON, CERT $CERT_FREQ/$CERT_IST/$CERT_SRC_ON)"
fi
