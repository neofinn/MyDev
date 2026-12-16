#!/usr/bin/env bash
# RelayDock's technician: runs on the server every 5 minutes (relaydock-technician.timer, set up by install.sh),
# the same way Kokal CRM's technician/watchdog looks after the CRM server.
# What it does by itself:
#   - starts any RelayDock service that isn't running, restarts the web app when it stops answering;
#   - checks HTTPS for the domain; reloads Caddy (at most once an hour) when the app answers but HTTPS doesn't;
#   - warns when the certificate runs out in under 14 days;
#   - frees disk when under 2 GB free: old Docker images and build cache only (never volumes or data);
#   - takes a database backup when the last one is more than 24 hours old, keeps the newest 14.
# It never touches .env, the database contents, other apps' containers or the Caddyfile.
# Problems it can't fix go to the AI technician in the RelayDock app (POST /api/technician/report, using
# RD_TECHNICIAN_TOKEN), which works out the cause with your model provider and fixes it with server commands.
# The same problems are handed over at most once every 6 hours.
# Report: /var/lib/relaydock/technician.json, log: /var/lib/relaydock/technician.log
#   ./technician.sh           one round (what the timer runs)
#   ./technician.sh status    show the last report and the latest actions
set -uo pipefail
cd "$(dirname "$0")" || exit 0
ST="${RELAYDOCK_STATE_DIR:-/var/lib/relaydock}"
LOG="$ST/technician.log"
mkdir -p "$ST"

if [ "${1:-}" = status ]; then
  cat "$ST/technician.json" 2>/dev/null || echo "No report yet."
  echo; echo "Latest actions:"; tail -15 "$LOG" 2>/dev/null || echo "  none"
  exit 0
fi

exec 9>"$ST/technician.lock"; flock -n 9 || exit 0
[ -f .env ] || exit 0
DOMAIN="$(grep -E '^DOMAIN=' .env | head -1 | cut -d= -f2-)"
PROFILES="$(grep -E '^COMPOSE_PROFILES=' .env | head -1 | cut -d= -f2-)"
now() { date -u +%FT%TZ; }
did() { printf '%s|%s\n' "$(now)" "$1" >> "$LOG"; }
running() { docker compose ps --status running --services 2>/dev/null | grep -qx "$1"; }
healthy() { [ "$(docker inspect -f '{{.State.Health.Status}}' "$(docker compose ps -q "$1" 2>/dev/null)" 2>/dev/null)" = healthy ]; }
https_ok() { [ -n "$DOMAIN" ] && curl -fsS -m 10 -o /dev/null "https://$DOMAIN/api/auth/state" 2>/dev/null; }
PROBLEMS=()

# ---- services
SERVICES="db env-gateway web"
case ",$PROFILES," in *,bundled-proxy,*) SERVICES="$SERVICES caddy" ;; esac
for svc in $SERVICES; do
  if ! running "$svc"; then
    if docker compose up -d "$svc" >/dev/null 2>&1; then did "Started $svc, which wasn't running."; else did "Couldn't start $svc."; fi
    sleep 10
  fi
done
if running web && ! healthy web; then
  sleep 30
  if ! healthy web; then
    docker compose restart web >/dev/null 2>&1 && did "Restarted web: its health check kept failing."
    sleep 30
  fi
fi
for svc in $SERVICES; do running "$svc" || PROBLEMS+=("$svc is not running"); done

# ---- HTTPS and the certificate
HTTPS=ok
if ! https_ok; then
  sleep 15
  if ! https_ok && healthy web && running caddy; then
    last=$(cat "$ST/caddy-reload" 2>/dev/null || echo 0)
    if [ $(( $(date +%s) - last )) -gt 3600 ]; then
      date +%s > "$ST/caddy-reload"
      docker compose exec -T caddy caddy reload --config /etc/caddy/Caddyfile --adapter caddyfile --force >/dev/null 2>&1 \
        && did "The app answered but HTTPS didn't: reloaded Caddy."
      sleep 20
    fi
  fi
  https_ok || { HTTPS=down; PROBLEMS+=("https://$DOMAIN does not answer"); }
fi
CERT_DAYS=""
if [ -n "$DOMAIN" ]; then
  end=$(echo | timeout 10 openssl s_client -connect "$DOMAIN:443" -servername "$DOMAIN" 2>/dev/null | openssl x509 -noout -enddate 2>/dev/null | cut -d= -f2)
  if [ -n "$end" ]; then
    CERT_DAYS=$(( ( $(date -d "$end" +%s) - $(date +%s) ) / 86400 ))
    [ "$CERT_DAYS" -lt 14 ] && PROBLEMS+=("certificate runs out in $CERT_DAYS days")
  fi
fi

# ---- disk
FREE_MB=$(df -Pm / | awk 'NR==2{print $4}')
if [ "$FREE_MB" -lt 2048 ]; then
  docker image prune -af --filter "until=168h" >/dev/null 2>&1
  docker builder prune -af --filter "until=168h" >/dev/null 2>&1
  journalctl --vacuum-time=7d >/dev/null 2>&1
  NEW=$(df -Pm / | awk 'NR==2{print $4}')
  did "Disk was low (${FREE_MB} MB free): removed old images and build cache, now ${NEW} MB free."
  FREE_MB=$NEW
  [ "$FREE_MB" -lt 1024 ] && PROBLEMS+=("only ${FREE_MB} MB of disk left")
fi

# ---- backups
LAST=$(ls -1t backups/relaydock-*.sql.gz 2>/dev/null | head -1)
AGE_H=0
if [ -n "$LAST" ]; then AGE_H=$(( ( $(date +%s) - $(stat -c %Y "$LAST") ) / 3600 )); fi
if running db && { [ -z "$LAST" ] || [ "$AGE_H" -ge 24 ]; }; then
  if ./backup.sh >/dev/null 2>&1; then
    did "Took the daily database backup."
    LAST=$(ls -1t backups/relaydock-*.sql.gz | head -1); AGE_H=0
    ls -1t backups/relaydock-*.sql.gz | tail -n +15 | xargs -r rm -f
  else
    PROBLEMS+=("the database backup failed")
  fi
fi

# ---- report
tail -n 500 "$LOG" > "$LOG.tmp" 2>/dev/null && mv "$LOG.tmp" "$LOG"
{
  printf '{"at":"%s","domain":"%s","https":"%s","cert_days":%s,"disk_free_mb":%s,"last_backup":"%s","problems":[' \
    "$(now)" "$DOMAIN" "$HTTPS" "${CERT_DAYS:-null}" "$FREE_MB" "${LAST##*/}"
  sep=""; for p in "${PROBLEMS[@]}"; do printf '%s"%s"' "$sep" "$p"; sep=","; done
  printf ']}\n'
} > "$ST/technician.json"

# ---- hand what's left to the AI technician in the app
TOKEN="$(grep -E '^RD_TECHNICIAN_TOKEN=' .env | head -1 | cut -d= -f2-)"
WEB_PORT="$(grep -E '^WEB_PORT=' .env | head -1 | cut -d= -f2-)"
if [ "${#PROBLEMS[@]}" -gt 0 ] && [ -n "$TOKEN" ] && running web; then
  KEY=$(printf '%s\n' "${PROBLEMS[@]}" | sha256sum | cut -c1-16)
  LAST_KEY=$(cut -d' ' -f1 "$ST/handed-over" 2>/dev/null); LAST_AT=$(cut -d' ' -f2 "$ST/handed-over" 2>/dev/null || echo 0)
  if [ "$KEY" != "$LAST_KEY" ] || [ $(( $(date +%s) - ${LAST_AT:-0} )) -gt 21600 ]; then
    if R=$(curl -fsS -m 20 -X POST -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' \
         --data-binary @"$ST/technician.json" "http://127.0.0.1:${WEB_PORT:-3100}/api/technician/report" 2>&1); then
      echo "$KEY $(date +%s)" > "$ST/handed-over"
      case "$R" in *threadId*) did "Handed the problems to the AI technician in the app." ;; esac
    fi
  fi
fi
exit 0
