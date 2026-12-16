#!/usr/bin/env bash
# Remove RelayDock from this server: its containers, volumes (database and project workspaces), images,
# the technician timer, and the site block install.sh added to an existing Caddy. Other apps are left alone.
#   sudo ./uninstall.sh            asks first
#   sudo ./uninstall.sh --yes      no questions
#   --keep-files                   keep this folder (.env, backups); otherwise it is deleted too
# A final database backup is written to /root/relaydock-final-<time>.sql.gz first.
set -uo pipefail
cd "$(dirname "$0")"
DIR="$(cd ../.. && pwd)"
YES=0; KEEP=0
for a in "$@"; do case "$a" in -y|--yes) YES=1 ;; --keep-files) KEEP=1 ;; *) echo "unknown option: $a"; exit 1 ;; esac; done
[ "$(id -u)" -eq 0 ] || { echo "run as root"; exit 1; }
DOMAIN="$(grep -E '^DOMAIN=' .env 2>/dev/null | head -1 | cut -d= -f2-)"

echo "This removes RelayDock${DOMAIN:+ ($DOMAIN)} from this server, including its database and workspaces."
if [ "$YES" != 1 ]; then read -rp "Continue? [y/N] " a; [ "$a" = y ] || exit 1; fi

if docker compose ps --services --status running 2>/dev/null | grep -qx db; then
  f="/root/relaydock-final-$(date +%Y%m%d-%H%M%S).sql.gz"
  docker compose exec -T db pg_dump -U relaydock relaydock | gzip > "$f" && chmod 600 "$f" && echo "Final backup: $f"
fi

# Technician timer
systemctl disable --now relaydock-technician.timer >/dev/null 2>&1
rm -f /etc/systemd/system/relaydock-technician.{service,timer}
systemctl daemon-reload >/dev/null 2>&1

# Site block in an existing Caddy (added by install.sh between the RelayDock marker and its closing brace)
for ct in $(docker ps --format '{{.Names}}'); do
  case "$ct" in relaydock-*) continue ;; esac
  src=$(docker inspect -f '{{range .Mounts}}{{if eq .Destination "/etc/caddy/Caddyfile"}}{{.Source}}{{end}}{{end}}' "$ct" 2>/dev/null)
  [ -z "$src" ] && d=$(docker inspect -f '{{range .Mounts}}{{if eq .Destination "/etc/caddy"}}{{.Source}}{{end}}{{end}}' "$ct" 2>/dev/null) && [ -n "$d" ] && src="$d/Caddyfile"
  [ -n "$src" ] && [ -f "$src" ] && grep -q '^# RelayDock (added by deploy/hostinger/install.sh)' "$src" || continue
  bak="$src.bak.$(date +%Y%m%d%H%M%S)"; cp -p "$src" "$bak"
  awk '/^# RelayDock \(added by deploy\/hostinger\/install.sh\)/{skip=1; next} skip&&/^}/{skip=0; next} !skip' "$bak" > "$src.new"
  cat "$src.new" > "$src"; rm -f "$src.new"
  if docker exec "$ct" caddy reload --config /etc/caddy/Caddyfile --adapter caddyfile >/dev/null 2>&1; then
    echo "Removed the RelayDock site from $src (backup: $bak) and reloaded $ct."
  else
    cat "$bak" > "$src"; echo "Caddy in $ct rejected the change; restored $src. Remove the ${DOMAIN} block by hand."
  fi
  docker network disconnect relaydock_edge "$ct" >/dev/null 2>&1
done

# Containers, volumes, images, networks; project environments the gateway started too
docker compose --profile bundled-proxy down -v --rmi local --remove-orphans >/dev/null 2>&1 && echo "Removed RelayDock containers, volumes and images."
docker images --format '{{.Repository}}:{{.Tag}}' | grep -E '^(relaydock/|[^ ]*/relaydock-)' | xargs -r docker rmi >/dev/null 2>&1 || true
ids=$(docker ps -aq --filter label=dev.relaydock.env); [ -n "$ids" ] && docker rm -f $ids >/dev/null && echo "Removed project environment containers."
hx=$(docker ps -aq --filter label=dev.relaydock.hostexec); [ -n "$hx" ] && docker rm -f $hx >/dev/null
vols=$(docker volume ls -q --filter label=dev.relaydock.env); [ -n "$vols" ] && docker volume rm $vols >/dev/null
docker image rm relaydock/web:latest relaydock/env-gateway:latest relaydock/workspace:latest >/dev/null 2>&1

if [ "$KEEP" != 1 ]; then cd / && rm -rf "$DIR" && echo "Deleted $DIR."; fi
rm -rf /var/lib/relaydock
echo "RelayDock is removed. Other apps on this server were not touched."
