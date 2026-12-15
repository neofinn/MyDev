#!/usr/bin/env bash
# Install or update RelayDock on a fresh or existing VPS with one command, as root:
#
#   curl -fsSL https://raw.githubusercontent.com/neofinn/relaydock/main/deploy/hostinger/bootstrap.sh | bash -s -- relay.example.com
#
# Clones (or updates) the repo in /opt/relaydock and runs install.sh unattended.
set -euo pipefail
DOMAIN="${1:-}"
DIR="${RELAYDOCK_DIR:-/opt/relaydock}"
REPO="${RELAYDOCK_REPO:-https://github.com/neofinn/relaydock.git}"

[ "$(id -u)" -eq 0 ] || { echo "Run as root." >&2; exit 1; }
command -v git >/dev/null 2>&1 || { apt-get update -qq && apt-get install -y -qq git; }

if [ -d "$DIR/.git" ]; then
  git -C "$DIR" pull --ff-only
else
  git clone "$REPO" "$DIR"
fi

if [ -f "$DIR/deploy/hostinger/.env" ]; then
  exec "$DIR/deploy/hostinger/install.sh" --yes
fi
[ -n "$DOMAIN" ] || { echo "Usage: bootstrap.sh <domain>" >&2; exit 1; }
exec "$DIR/deploy/hostinger/install.sh" --domain "$DOMAIN" --yes
