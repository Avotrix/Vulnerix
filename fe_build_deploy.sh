#!/bin/bash
# fe_build_deploy.sh — canonical frontend build+deploy for Vulnerix.
# ALWAYS passes the required VITE build args (missing them => blank app:
# "supabaseUrl is required"). Reads values from .env so they're never hardcoded.
# Use after changing VITE_SUPABASE_URL or the anon key:  sudo bash fe_build_deploy.sh
# Port: WEB_PORT=8080 (default: the port the running container already uses, else 8080).
set -e
cd "$(dirname "$0")"
CUR_PORT=$(docker port vulnerix-frontend 80 2>/dev/null | head -1 | sed 's/.*://')
WEB_PORT="${WEB_PORT:-${CUR_PORT:-8080}}"

VITE_URL=$(grep -E '^VITE_SUPABASE_URL=' .env | tail -1 | cut -d= -f2- | tr -d '"')
VITE_KEY=$(grep -E '^VITE_SUPABASE_PUBLISHABLE_KEY=' .env | tail -1 | cut -d= -f2- | tr -d '"')

if [ -z "$VITE_URL" ] || [ -z "$VITE_KEY" ]; then
  echo "ERROR: VITE_SUPABASE_URL / VITE_SUPABASE_PUBLISHABLE_KEY missing from .env"; exit 1
fi

# Login by emailed code (docs/security.md) is set in the Supabase .env; the web app must match it.
SB_ENV="${SUPABASE_DOCKER_DIR:-../supabase/docker}/.env"
LOGIN_CODE=false
if [ -r "$SB_ENV" ]; then
  if grep -qiE '^LOGIN_EMAIL_CODE="?true"?[[:space:]]*$' "$SB_ENV"; then LOGIN_CODE=true; fi
else
  echo "WARNING: $SB_ENV not found; building without login by emailed code. Set SUPABASE_DOCKER_DIR if your server uses it."
fi
echo "Login by emailed code: $LOGIN_CODE"

# Public demo on sample data (docs/demo.md). Off unless .env says VITE_DEMO="true".
DEMO=false
if grep -qiE '^VITE_DEMO="?true"?[[:space:]]*$' .env; then DEMO=true; fi
echo "Public demo: $DEMO"

echo "Building vulnerix-frontend:latest with VITE_SUPABASE_URL=$VITE_URL (key len ${#VITE_KEY})"
docker build \
  --build-arg VITE_SUPABASE_URL="$VITE_URL" \
  --build-arg VITE_SUPABASE_PUBLISHABLE_KEY="$VITE_KEY" \
  --build-arg VITE_LOGIN_EMAIL_CODE="$LOGIN_CODE" \
  --build-arg VITE_DEMO="$DEMO" \
  -t vulnerix-frontend:latest . 2>&1 | tail -6

# Verify the URL is embedded before deploying (guards against blank-app regressions).
CID=$(docker create vulnerix-frontend:latest)
TMP="/tmp/fe_verify_$$"; mkdir -p "$TMP"
docker cp "$CID":/usr/share/nginx/html/static/ "$TMP"/ >/dev/null 2>&1 || true
docker rm "$CID" >/dev/null 2>&1 || true
BUNDLE=$(ls "$TMP"/static/index-*.js 2>/dev/null | head -1)
if [ -z "$BUNDLE" ] || ! grep -q "$VITE_URL" "$BUNDLE"; then
  echo "ABORT: supabase URL not embedded in bundle — not deploying."; rm -rf "$TMP"; exit 1
fi
rm -rf "$TMP"
echo "[OK] supabase URL embedded."

# Swap the running container.
docker stop vulnerix-frontend 2>/dev/null || true
docker rm vulnerix-frontend 2>/dev/null || true
docker run -d --name vulnerix-frontend --restart unless-stopped -p "$WEB_PORT":80 vulnerix-frontend:latest
sleep 2
echo "=== status ==="; docker ps --filter name=vulnerix-frontend --format '{{.Image}} {{.Status}} {{.Ports}}'
echo "=== serve ==="; curl -s -o /dev/null -w "HTTP %{http_code}\n" http://localhost:$WEB_PORT/
