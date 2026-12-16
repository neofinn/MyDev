#!/usr/bin/env bash
# Turn on phone-app building: downloads the "mobile" environment image (Android SDK, JDK 21, Node 24,
# Capacitor and Expo CLIs; ~4 GB, 5-15 minutes the first time). New projects can then pick
# "relaydock/workspace-mobile:latest" as their image. Run again to turn it off: ./enable-mobile.sh --off
set -euo pipefail
cd "$(dirname "$0")"
[ -f .env ] || { echo "Run install.sh first" >&2; exit 1; }
grep -q '^COMPOSE_PROFILES=' .env || printf '\nCOMPOSE_PROFILES=\n' >> .env
cur=$(grep '^COMPOSE_PROFILES=' .env | tail -1 | cut -d= -f2-)
others=$(echo "$cur" | tr ',' '\n' | grep -vx 'mobile' | grep -v '^$' | paste -sd, - || true)
if [ "${1:-}" = "--off" ]; then
  sed -i "s|^COMPOSE_PROFILES=.*|COMPOSE_PROFILES=${others}|" .env
  docker image rm relaydock/workspace-mobile:latest 2>/dev/null || true
  echo "Phone-app image turned off."
  exit 0
fi
avail=$(df -Pk /var/lib/docker 2>/dev/null | awk 'NR==2{print int($4/1048576)}')
if [ "${avail:-99}" -lt 8 ]; then echo "Only ${avail} GB free; the mobile image needs about 8 GB." >&2; exit 1; fi
sed -i "s|^COMPOSE_PROFILES=.*|COMPOSE_PROFILES=${others:+$others,}mobile|" .env
# Let projects use the image (older .env files list only the default image).
if grep -q '^RD_ALLOWED_IMAGES=' .env; then
  grep '^RD_ALLOWED_IMAGES=' .env | grep -q 'relaydock/workspace-mobile' \
    || sed -i 's|^RD_ALLOWED_IMAGES=\(.*\)|RD_ALLOWED_IMAGES=\1,relaydock/workspace-mobile:latest|' .env
fi
echo "Getting the mobile environment image (this takes a while the first time)…"
. ./images.sh
if from_source; then compose build workspace-mobile-image; else pull_images workspace-mobile; fi
compose up -d
echo "Done. In RelayDock: Projects → New project → Image: relaydock/workspace-mobile:latest"
