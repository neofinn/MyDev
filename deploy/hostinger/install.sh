#!/usr/bin/env bash
# One-shot installer for a Hostinger VPS (Ubuntu 22.04/24.04, ideally the "Ubuntu with Docker" template).
# Run from deploy/hostinger:   sudo ./install.sh
set -euo pipefail
cd "$(dirname "$0")"

say() { printf '\n\033[1;36m==> %s\033[0m\n' "$*"; }
die() { printf '\033[1;31mError: %s\033[0m\n' "$*" >&2; exit 1; }
port_in_use() { (exec 3<>"/dev/tcp/127.0.0.1/$1") 2>/dev/null; }

[ "$(id -u)" -eq 0 ] || die "run as root (sudo ./install.sh)"

if ! command -v docker >/dev/null 2>&1; then
  say "Installing Docker Engine"
  curl -fsSL https://get.docker.com | sh
fi
docker compose version >/dev/null 2>&1 || die "docker compose plugin missing (apt-get install docker-compose-plugin)"

if [ ! -f .env ]; then
  say "Creating .env"
  read -rp "Domain for RelayDock (e.g. relaydock.example.com): " DOMAIN
  [ -n "$DOMAIN" ] || die "domain is required"
  cp .env.example .env
  sed -i "s|^DOMAIN=.*|DOMAIN=${DOMAIN}|" .env
  sed -i "s|^POSTGRES_PASSWORD=.*|POSTGRES_PASSWORD=$(openssl rand -hex 24)|" .env
  sed -i "s|^RELAYDOCK_MASTER_KEY=.*|RELAYDOCK_MASTER_KEY=$(openssl rand -base64 32)|" .env
  sed -i "s|^RD_GATEWAY_SECRET=.*|RD_GATEWAY_SECRET=$(openssl rand -hex 32)|" .env
  chmod 600 .env
  # Something else already serving 80/443 (Caddy, nginx, Traefik, ...)? Then run behind it.
  if port_in_use 80 || port_in_use 443; then
    say "Ports 80/443 are already in use: RelayDock will run behind your existing web server"
    sed -i "s|^COMPOSE_PROFILES=.*|COMPOSE_PROFILES=|" .env
  fi
fi
set -a; . ./.env; set +a
BUNDLED=0; case ",${COMPOSE_PROFILES:-}," in *,bundled-proxy,*) BUNDLED=1 ;; esac
WEB_PORT=${WEB_PORT:-3100}

say "Checking DNS for ${DOMAIN}"
PUBLIC_IP=$(curl -fsS4 https://api.ipify.org || true)
DNS_IP=$(getent ahostsv4 "$DOMAIN" | awk 'NR==1{print $1}' || true)
if [ -n "$PUBLIC_IP" ] && [ "$DNS_IP" != "$PUBLIC_IP" ]; then
  echo "  ${DOMAIN} resolves to '${DNS_IP:-nothing}', this VPS is ${PUBLIC_IP}."
  echo "  Add an A record in Hostinger DNS, otherwise HTTPS certificates will fail."
  read -rp "  Continue anyway? [y/N] " a; [ "$a" = "y" ] || exit 1
fi

if [ "$BUNDLED" = 1 ] && command -v ufw >/dev/null 2>&1 && ufw status | grep -q "Status: active"; then
  say "Opening ports 80/443 in ufw"
  ufw allow 80/tcp >/dev/null; ufw allow 443/tcp >/dev/null; ufw allow 443/udp >/dev/null
fi

say "Building images and starting containers (first build takes a few minutes)"
docker compose up -d --build

say "Waiting for the web app"
for _ in $(seq 1 60); do
  if [ "$(docker inspect -f '{{.State.Health.Status}}' relaydock-web-1 2>/dev/null)" = "healthy" ]; then break; fi
  sleep 3
done
docker compose ps

if [ "$BUNDLED" = 0 ]; then
  # A proxy running in a container can't see the host's 127.0.0.1: put it on RelayDock's edge network.
  PROXY_CT=$(docker ps --filter publish=443 --format '{{.Names}}' | grep -v '^relaydock-' | head -1 || true)
  UPSTREAM="127.0.0.1:${WEB_PORT}"
  if [ -n "$PROXY_CT" ] && [ "$(docker inspect -f '{{.HostConfig.NetworkMode}}' "$PROXY_CT")" != "host" ]; then
    docker network connect relaydock_edge "$PROXY_CT" 2>/dev/null || true
    UPSTREAM="relaydock-web-1:3000"
    echo "  Connected proxy container '${PROXY_CT}' to the relaydock_edge network."
  fi
  cat <<MSG

Your existing web server must forward ${DOMAIN} to RelayDock. For Caddy, add this site block
to its Caddyfile and reload it (caddy reload / docker exec ${PROXY_CT:-<caddy>} caddy reload --config /etc/caddy/Caddyfile):

  ${DOMAIN} {
    encode zstd gzip
    reverse_proxy ${UPSTREAM} {
      flush_interval -1
    }
  }

For nginx: proxy_pass http://${UPSTREAM}; with proxy_buffering off; (chat uses streaming responses).
MSG
fi

cat <<MSG

RelayDock is starting at https://${DOMAIN}

1. Open it in Safari on your iPhone, create the owner account, then Share > Add to Home Screen.
2. Settings > VPS environment gateways > Add:
     URL:            http://env-gateway:8787
     Shared secret:  ${RD_GATEWAY_SECRET}
3. Add a model provider (Anthropic key or OpenAI-compatible URL/key/model), GitHub and MCP as needed.

Back up deploy/hostinger/.env (it holds RELAYDOCK_MASTER_KEY). Update later with: ./update.sh
MSG
