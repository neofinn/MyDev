# Sourced by install.sh, update.sh and enable-*.sh (from deploy/hostinger). RelayDock's images come ready-built from
# a registry: pulled, then tagged relaydock/<name>:latest, which is what docker-compose.yml and the gateway use.
# Set RD_BUILD_FROM_SOURCE=1 in .env to build them from a full checkout of the repository instead.

env_get() { [ -f .env ] && grep "^$1=" .env | tail -n 1 | cut -d= -f2- || true; }
RD_REGISTRY="${RD_REGISTRY:-$(env_get RD_REGISTRY)}"; RD_REGISTRY="${RD_REGISTRY:-ghcr.io/neofinn}"
RD_TAG="${RD_TAG:-$(env_get RD_TAG)}"; RD_TAG="${RD_TAG:-latest}"

from_source() { [ "$(env_get RD_BUILD_FROM_SOURCE)" = 1 ] && [ -d ../../apps ]; }

compose() {
  if from_source; then docker compose -f docker-compose.yml -f docker-compose.build.yml "$@"; else docker compose "$@"; fi
}

# Extra environment images for the profiles turned on in .env (studio, mobile).
profile_images() {
  case ",$(env_get COMPOSE_PROFILES)," in *,studio,*) echo workspace-studio ;; esac
  case ",$(env_get COMPOSE_PROFILES)," in *,mobile,*) echo workspace-mobile ;; esac
}

# pull_images web env-gateway workspace ...: pull each from the registry and tag it relaydock/<name>:latest.
pull_images() {
  for n in "$@"; do
    echo "  pulling ${RD_REGISTRY}/relaydock-${n}:${RD_TAG}"
    docker pull -q "${RD_REGISTRY}/relaydock-${n}:${RD_TAG}" >/dev/null \
      && docker tag "${RD_REGISTRY}/relaydock-${n}:${RD_TAG}" "relaydock/${n}:latest" \
      || { echo "Couldn't pull ${RD_REGISTRY}/relaydock-${n}:${RD_TAG}" >&2; return 1; }
  done
}

# Replace these deploy files (scripts, compose file, Caddyfile) with the ones shipped in relaydock/web:latest.
# .env and anything else not in the kit stay. Files are moved into place, so a script running now keeps its copy.
refresh_kit() {
  local tmp cid
  tmp=$(mktemp -d)
  cid=$(docker create relaydock/web:latest) || return 1
  docker cp "$cid:/deploy/hostinger/." "$tmp/" >/dev/null && docker rm "$cid" >/dev/null || { docker rm "$cid" >/dev/null 2>&1; rm -rf "$tmp"; return 1; }
  local changed=0 f
  for f in "$tmp"/* "$tmp"/.env.example; do
    [ -e "$f" ] || continue
    if ! cmp -s "$f" "./$(basename "$f")"; then mv -f "$f" "./$(basename "$f")"; changed=1; fi
  done
  rm -rf "$tmp"
  [ "$changed" = 1 ]
}
