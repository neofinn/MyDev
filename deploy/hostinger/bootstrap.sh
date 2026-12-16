#!/usr/bin/env bash
# Install (or update) RelayDock on a VPS with one command, as root. No source code or GitHub access needed:
#
#   curl -fsSL https://mydev.kokalscm.tech/install.sh | bash -s -- your.domain.com
#
# Installs Docker if needed, takes the deploy files out of the ready-built web image into /opt/relaydock,
# then runs install.sh unattended. Running it again on an installed server updates it.
set -euo pipefail
DOMAIN="${1:-}"
DIR="${RELAYDOCK_DIR:-/opt/relaydock}"
REGISTRY="${RD_REGISTRY:-ghcr.io/neofinn}"
TAG="${RD_TAG:-latest}"

[ "$(id -u)" -eq 0 ] || { echo "Run as root." >&2; exit 1; }
if ! command -v docker >/dev/null 2>&1; then
  echo "==> Installing Docker Engine"
  curl -fsSL https://get.docker.com | sh
fi

echo "==> Downloading RelayDock"
docker pull -q "$REGISTRY/relaydock-web:$TAG" >/dev/null
docker tag "$REGISTRY/relaydock-web:$TAG" relaydock/web:latest
mkdir -p "$DIR/deploy/hostinger"
cid=$(docker create relaydock/web:latest)
docker cp "$cid:/deploy/hostinger/." "$DIR/deploy/hostinger/" >/dev/null
docker rm "$cid" >/dev/null
chmod +x "$DIR"/deploy/hostinger/*.sh
# Keep pulling from the same place later on (update.sh reads these from .env).
if [ -f "$DIR/deploy/hostinger/.env" ]; then
  exec "$DIR/deploy/hostinger/update.sh"
fi
[ -n "$DOMAIN" ] || { echo "Usage: install.sh <domain>" >&2; exit 1; }
"$DIR/deploy/hostinger/install.sh" --domain "$DOMAIN" --yes
if [ "$REGISTRY" != ghcr.io/neofinn ] || [ "$TAG" != latest ]; then
  printf '\nRD_REGISTRY=%s\nRD_TAG=%s\n' "$REGISTRY" "$TAG" >> "$DIR/deploy/hostinger/.env"
fi
