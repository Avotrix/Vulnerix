#!/bin/bash
# Deploy Vulnerix edge functions into the Supabase stack (Linux).
# Deploys every folder in supabase/functions that has an index.ts.
# Usage: bash deploy-functions.sh [function-name]
# Needs docker access (root or a user in the docker group) for the restart.
set -e
cd "$(dirname "$0")"
SOURCE="supabase/functions"
SUPABASE_DOCKER_DIR="${SUPABASE_DOCKER_DIR:-../supabase/docker}"
TARGET="$SUPABASE_DOCKER_DIR/volumes/functions"
CONTAINER="${FUNCTIONS_CONTAINER:-supabase-edge-functions}"

if [ ! -d "$TARGET" ]; then
  echo "[ERROR] $TARGET not found. Set SUPABASE_DOCKER_DIR to your supabase/docker folder."
  exit 1
fi

ALL=()
for d in "$SOURCE"/*/; do
  [ -f "$d/index.ts" ] && ALL+=("$(basename "$d")")
done

if [ -n "$1" ]; then
  if [ ! -f "$SOURCE/$1/index.ts" ]; then
    echo "[ERROR] Unknown function '$1'. Available: ${ALL[*]}"
    exit 1
  fi
  TO_DEPLOY=("$1")
else
  TO_DEPLOY=("${ALL[@]}")
fi

echo "Deploying ${#TO_DEPLOY[@]} function(s) to $TARGET ..."
for fn in "${TO_DEPLOY[@]}"; do
  mkdir -p "$TARGET/$fn"
  cp -rf "$SOURCE/$fn"/. "$TARGET/$fn"/
  echo "  [OK] $fn"
done

echo "Restarting $CONTAINER ..."
if docker restart "$CONTAINER" >/dev/null; then
  echo "Done. Functions are live."
else
  echo "[ERROR] Could not restart $CONTAINER. Run as root (sudo) or add your user to the docker group."
  exit 1
fi
