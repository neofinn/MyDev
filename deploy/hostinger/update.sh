#!/usr/bin/env bash
# Pull the latest code and rebuild/restart the containers. Data volumes are kept.
set -euo pipefail
cd "$(dirname "$0")"
git -C ../.. pull --ff-only
# Installs from before COMPOSE_PROFILES existed always used the bundled Caddy: keep it that way.
grep -q '^COMPOSE_PROFILES=' .env || printf '\nCOMPOSE_PROFILES=bundled-proxy\n' >> .env
docker compose up -d --build
docker image prune -f >/dev/null
docker compose ps
