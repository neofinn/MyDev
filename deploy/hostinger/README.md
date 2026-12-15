# Deploy RelayDock on a Hostinger VPS

Everything runs in **separate containers** on one VPS:

| Container | Role | Exposed |
|---|---|---|
| `caddy` | HTTPS with automatic Let's Encrypt certificates, reverse proxy (skipped if the VPS already has a web server, see below) | **80, 443** (only public entry point) |
| `web` | Next.js PWA + API gateway + agent runner | `127.0.0.1:3100` only |
| `db` | PostgreSQL 16 (volume `pgdata`) | internal |
| `env-gateway` | Docker Environment Gateway (holds the Docker socket) | internal, no internet |
| `rd-p-…` | one isolated container per project, created on demand | none |

`db` and `env-gateway` sit on an internal-only network. The web app reaches the gateway at `http://env-gateway:8787`, signed with `RD_GATEWAY_SECRET`.

> Hostinger **shared/web/cloud hosting can't run Docker**. You need a **VPS** (KVM). KVM 2 (2 vCPU, 8 GB) is comfortable; KVM 1 (4 GB) works for one or two small projects.

## 1. Prepare the VPS (hPanel)

1. **VPS → OS & Panel → Operating System**: choose **Ubuntu 24.04 with Docker** (plain Ubuntu also works; the installer adds Docker).
2. **VPS → Security → Firewall**: allow inbound **22** (SSH), **80** and **443** (TCP; also UDP 443 for HTTP/3). Nothing else is needed.
3. **DNS**: add an **A record** for your subdomain (e.g. `relaydock.yourdomain.com`) pointing to the VPS IP.
   - Domain at Hostinger: **Domains → DNS / Nameservers → DNS records**.
   - Domain elsewhere: add the A record at your registrar.
4. Note the root password, or add your SSH key under **VPS → Settings → SSH keys**.

## 2. Install with one command

Open a root shell on the VPS (hPanel **VPS → Overview → Browser terminal**, or `ssh root@<VPS_IP>`) and run:

```bash
curl -fsSL https://raw.githubusercontent.com/neofinn/relaydock/main/deploy/hostinger/bootstrap.sh | bash -s -- relay.yourdomain.com
```

This clones the repo to `/opt/relaydock` and runs `deploy/hostinger/install.sh --domain … --yes`, which:
- installs Docker if it's missing, and adds a 2 GB swap file on VPSes with less than 6 GB of memory,
- writes `.env` with freshly generated secrets (`POSTGRES_PASSWORD`, `RELAYDOCK_MASTER_KEY`, `RD_GATEWAY_SECRET`, mode 600),
- checks that DNS points at this VPS and opens 80/443 in `ufw` if it is active,
- builds the images (the first build takes about 5 minutes) and starts the containers,
- if another web server already uses 80/443, routes the domain through it (below).

Running the same command again updates an existing install. For the interactive version:
`git clone https://github.com/neofinn/relaydock.git /opt/relaydock && cd /opt/relaydock/deploy/hostinger && ./install.sh`.

### VPS that already runs a web server on 80/443

If something already listens on 80/443 (for example a Caddy serving other sites), the installer
leaves the bundled Caddy off (`COMPOSE_PROFILES=` in `.env`). RelayDock then listens on
`127.0.0.1:3100` only, and your existing server forwards the new domain to it. If that server runs
in a container, the installer connects it to the `relaydock_edge` network, and the upstream is
`relaydock-web-1:3000`.

For **Caddy** (on the host at `/etc/caddy/Caddyfile`, or in a container with a bind-mounted Caddyfile)
the installer adds the site itself with `--yes` (or after asking): it backs up the Caddyfile
(`Caddyfile.bak.<time>`), appends the block, validates and reloads Caddy, and restores the backup if
Caddy rejects it. Your other sites are not changed. For anything else it prints the block to add:

```caddy
relaydock.yourdomain.com {
	encode zstd gzip
	reverse_proxy 127.0.0.1:3100 {   # or relaydock-web-1:3000 for a Caddy container
		flush_interval -1            # chat streams over SSE: don't buffer
	}
}
```

Then reload Caddy (`systemctl reload caddy`, or `docker exec <caddy> caddy reload --config /etc/caddy/Caddyfile`).
For nginx use `proxy_pass http://127.0.0.1:3100;` with `proxy_buffering off;`. Your other sites are not touched.

## 3. First run

1. Open `https://<your-domain>` in Safari on the iPhone, create the owner account, then **Share → Add to Home Screen**.
2. The owner account gets this VPS's environment gateway (**This VPS**, `http://env-gateway:8787`) automatically. To add it by hand: **Settings → VPS environment gateways → Add** with the `RD_GATEWAY_SECRET` from `.env`.
3. Add a model provider (Anthropic key, or any OpenAI-compatible URL + key + model), and optionally GitHub and MCP connectors.
4. **Projects → New** creates the project's isolated container.

## Operations

| Task | Command (in `deploy/hostinger`) |
|---|---|
| Status | `docker compose ps` |
| Logs | `docker compose logs -f web` (or `caddy`, `env-gateway`, `db`) |
| Update to latest code | `./update.sh` |
| Database backup | `./backup.sh` → `backups/*.sql.gz` |
| Restore | `gunzip -c backups/FILE.sql.gz \| docker compose exec -T db psql -U relaydock relaydock` |
| Stop / start | `docker compose stop` / `docker compose up -d` |

**Back up `.env` somewhere safe.** `RELAYDOCK_MASTER_KEY` encrypts every stored API key and token; without it they can't be recovered.

Optional settings in `.env`: `RELAYDOCK_ALLOW_SIGNUP`, `GITHUB_CLIENT_ID`/`GITHUB_CLIENT_SECRET` (OAuth callback `https://<domain>/api/github/oauth/callback`), `RD_MAX_ENVIRONMENTS`, `RD_DEFAULT_CPUS`, `RD_DEFAULT_MEMORY_MB`, `RD_ALLOWED_IMAGES`. Run `docker compose up -d` after editing.

## Security notes

- `env-gateway` mounts `/var/run/docker.sock`, which is root-equivalent on the VPS. It is never published and has no internet access, but use this VPS only for RelayDock.
- Project containers run as uid 1000 with all capabilities dropped, `no-new-privileges`, CPU/memory/PID limits and a private network each. For stronger isolation, install gVisor and set `RD_RUNTIME=runsc` in `.env`.
- Keep SSH key-only if you can (Hostinger: add a key, then set `PasswordAuthentication no` in `/etc/ssh/sshd_config`).

## Troubleshooting

- **Certificate errors / site not loading**: DNS must point at the VPS and ports 80/443 must be open in the hPanel firewall. `docker compose logs caddy` shows ACME errors.
- **Gateway test fails in Settings**: the URL must be exactly `http://env-gateway:8787` and the secret must match `.env`. Check `docker compose logs env-gateway`.
- **Build killed (out of memory) on KVM 1**: add swap (`fallocate -l 4G /swapfile && chmod 600 /swapfile && mkswap /swapfile && swapon /swapfile`) and rerun `./install.sh`.
