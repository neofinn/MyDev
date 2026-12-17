# Deploy RelayDock on a VPS (XiteNodes, Hostinger, or any Ubuntu VPS)

The scripts in this folder work on any Ubuntu 22.04/24.04 VPS with root access. The steps below name Hostinger's panel; on **XiteNodes**, pick an Ubuntu 24.04 VPS with at least 4 GB RAM, open its **console** in the XiteNodes panel (or SSH in), point your domain's A record at its IP, and run the same one-command install from section 2.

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
curl -fsSL https://mydev.kokalscm.tech/install.sh | bash -s -- relay.yourdomain.com
```

No source code or GitHub access is needed: RelayDock ships as ready-built images
(`ghcr.io/neofinn/relaydock-*`). The installer installs Docker if it's missing, takes the deploy files
out of the web image into `/opt/relaydock/deploy/hostinger`, and runs `install.sh --domain … --yes`, which:
- adds a 2 GB swap file on VPSes with less than 6 GB of memory,
- writes `.env` with freshly generated secrets (`POSTGRES_PASSWORD`, `RELAYDOCK_MASTER_KEY`, `RD_GATEWAY_SECRET`, mode 600),
- checks that DNS points at this VPS and opens 80/443 in `ufw` if it is active,
- downloads the images and starts the containers,
- if another web server already uses 80/443, routes the domain through it (below).

Running the same command again updates an existing install, and so does **Settings → Update app** (or `./update.sh`).
For the interactive version, run `./install.sh` in `/opt/relaydock/deploy/hostinger` afterwards.

To build from source instead (you need the repository): clone it to `/opt/relaydock`, put
`RD_BUILD_FROM_SOURCE=1` in `.env`, and run `./install.sh`.

### Invite people instead

People don't need their own server to use your RelayDock: **Settings → People → Invite** makes a single-use link.
They get their own account and can create projects on your server, up to `RELAYDOCK_MEMBER_PROJECTS` (3),
each with up to `RELAYDOCK_MEMBER_CPUS` (2) CPUs and `RELAYDOCK_MEMBER_MEMORY_MB` (4096) MB. They never see your
projects or keys, and never get server commands, the technician, the server terminal or updates.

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
| Technician report | `./technician.sh status` |
| Skills for every project | `./skills.sh add <repo URL, folder or .zip> [names]`, `./skills.sh list`, `./skills.sh remove <name>` |
| Read a video (transcript) | `./watch-video.sh <file or URL> [language]` (needs the studio image: `./enable-studio.sh`) |
| Remove RelayDock from this server | `sudo ./uninstall.sh` (see below) |

### The technician

`install.sh` sets up `relaydock-technician.timer`, which runs `technician.sh` every 5 minutes, like Kokal CRM's
technician. On its own it starts any RelayDock service that has stopped, restarts the web app when its health check
keeps failing, reloads Caddy (at most hourly) when the app answers but HTTPS doesn't, frees disk (old images and build
cache only) when under 2 GB is free, and takes a database backup every 24 hours (keeps the newest 14). It also
reports a certificate that runs out within 14 days. It never touches `.env`, data volumes, other apps or the Caddyfile.
Report: `/var/lib/relaydock/technician.json`; log: `/var/lib/relaydock/technician.log`.

Problems the watchdog can't fix go to the **AI technician** in the app (a chat named *Technician · This VPS*). It uses
your default model provider to find the cause, runs commands on the server as root through the gateway
(`RD_HOST_EXEC=1`, on by default here), and reads the docs of the APIs you connected (Settings → APIs) and calls them, for example
Hostinger's API for DNS. The same problems are handed over at most once every 6 hours. Choose how much it may do in **Settings → VPS
environment gateways → This VPS → Technician**:

| Mode | Read-only commands | Changes (restart, edit config, install) | Destructive (stop service, delete volumes, firewall, reboot) |
|---|---|---|---|
| Ask (default) | run | wait for your approval | wait for your approval |
| Auto | run | run | wait for your approval |
| Off | – | – | – |

You can also open the technician yourself (menu → **Technician**) and ask it anything about the server.

**Skills for every project.** In the technician chat you can paste a repository link, or tap 📎 to send a video or a
zipped repository from your phone (files go to `/var/lib/relaydock/uploads`). The technician reads a video through its
transcript (`watch-video.sh`: the video's subtitles, or speech to text with whisper.cpp on the server; nothing is sent
anywhere), finds the skills it recommends, and installs them with `skills.sh` into `/var/lib/relaydock/skills`. Every
project environment sees them at `/opt/server-skills`: new environments mount the folder, and `skills.sh` copies it into
environments that are running. The agent in each project loads them with `use_skill`, next to the built-in skills in
`/opt/skills`. YouTube often refuses downloads from servers; then attach the video file instead of the link. Skills that
need a program the environment images don't have need a change to the images in the repository. To remove the AI technician's
access to the server entirely, set `RD_HOST_EXEC=0` in `.env` and run `docker compose up -d`.

### Moving to another server

1. On the new server, run the one-command install (section 2), after pointing the domain's A record at it.
2. Optional: copy your data. On the old server, run `./backup.sh`. Copy that file and `.env` (same `RELAYDOCK_MASTER_KEY`) to the new
   server, then restore the database with the Restore command above.
3. On the old server: `sudo /opt/relaydock/deploy/hostinger/uninstall.sh --yes`. It writes a final
   database backup to `/root`. Then it removes RelayDock's containers, volumes, images, project environments and technician timer,
   and the site block `install.sh` added to an existing Caddy (backed up, rolled back if Caddy rejects it).
   Last, it deletes `/opt/relaydock`. Other apps on the server are not touched.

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
