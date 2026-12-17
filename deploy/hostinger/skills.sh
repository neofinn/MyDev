#!/usr/bin/env bash
# Skills installed on this server for every project environment (the technician's "hard-coded" skills).
#   ./skills.sh add <git URL | GitHub folder URL | folder | .zip | .tar.gz> [skill name ...]
#   ./skills.sh list
#   ./skills.sh remove <skill name>
#   ./skills.sh sync
# A skill is a folder with a SKILL.md (and any scripts or references next to it). `add` finds every SKILL.md in the
# source (or just the named ones), copies each skill to /var/lib/relaydock/skills/<name> and rewrites the index.
# New environments mount that folder read-only at /opt/server-skills; `sync` (run by add and remove) copies it into
# environments created before. The agent in every project reads them with use_skill.
set -euo pipefail
DIR="${RD_SERVER_SKILLS_DIR:-/var/lib/relaydock/skills}"
mkdir -p "$DIR"

die() { echo "$*" >&2; exit 1; }

# The `name:` from a SKILL.md's front matter, else its folder name; only letters, digits, dot, dash and underscore.
skill_name() {
  local n
  n="$(awk '/^---/{c++; if(c==2) exit; next} c==1 && /^name:/{sub(/^name:[ ]*/,""); gsub(/["\047]/,""); print; exit}' "$1/SKILL.md")"
  [ -n "$n" ] || n="$(basename "$1")"
  printf %s "$n" | tr 'A-Z ' 'a-z-' | tr -cd 'a-z0-9._-' | cut -c1-64
}

index() {
  {
    echo "# Skills added on this server"
    echo
    echo "Installed by the server technician in /opt/server-skills. Read one with use_skill before that kind of work."
    echo
    for f in "$DIR"/*/SKILL.md; do
      [ -f "$f" ] || continue
      name=$(basename "$(dirname "$f")")
      desc=$(awk '
        /^---/ { n++; if (n == 2) exit; next }
        n != 1 { next }
        grab && /^[ \t]/ { sub(/^[ \t]+/, ""); out = out " " $0; next }
        grab { exit }
        /^description:/ { sub(/^description:[ ]*/, ""); if ($0 ~ /^[>|][-+]?$/) grab = 1; else { out = $0; exit } }
        END { gsub(/^[ "\047]+|[ "\047]+$/, "", out); print substr(out, 1, 240) }' "$f")
      echo "- **$name**: $desc"
    done
  } > "$DIR/INDEX.md"
  chmod -R a+rX "$DIR"
}

# Copy the skills into running environments that don't mount the folder (those created before it existed).
sync() {
  local c n=0 skipped=0
  command -v docker >/dev/null || { echo "Docker not found: nothing synced."; return 0; }
  for c in $(docker ps -q --filter label=dev.relaydock.env=1); do
    if docker inspect -f '{{range .Mounts}}{{.Destination}} {{end}}' "$c" | grep -qw /opt/server-skills; then
      skipped=$((skipped + 1)); continue
    fi
    docker exec -u 0 "$c" rm -rf /opt/server-skills 2>/dev/null || true
    if docker cp "$DIR/." "$c:/opt/server-skills" >/dev/null 2>&1; then n=$((n + 1)); else echo "  could not copy into $(docker inspect -f '{{.Name}}' "$c")" >&2; fi
  done
  echo "Synced: copied into $n running environment(s); $skipped mount the folder already. Stopped environments get them when they are recreated, or run ./skills.sh sync after starting them."
}

add() {
  local src="${1:?usage: skills.sh add <git URL | folder | .zip | .tar.gz> [skill ...]}"; shift
  local root sub="" ref="" url="$src" origin
  tmp="$(mktemp -d)"; trap 'rm -rf "$tmp"' EXIT
  if [[ "$src" =~ ^https://github\.com/([^/]+)/([^/]+)/(tree|blob)/([^/]+)(/(.*))?$ ]]; then
    url="https://github.com/${BASH_REMATCH[1]}/${BASH_REMATCH[2]}"; ref="${BASH_REMATCH[4]}"; sub="${BASH_REMATCH[6]:-}"
    sub="${sub%/SKILL.md}"
  fi
  if [[ "$url" =~ ^(https://|git@) ]]; then
    git init -q "$tmp/src"
    git -C "$tmp/src" fetch -q --depth 1 "$url" "${ref:-HEAD}" || die "Could not fetch $url${ref:+ at $ref}"
    git -C "$tmp/src" checkout -q FETCH_HEAD
    origin="$url${ref:+ ($ref)} at commit $(git -C "$tmp/src" rev-parse --short HEAD)"
    root="$tmp/src"
  elif [ -d "$src" ]; then
    root="$(cd "$src" && pwd)"; origin="$root"
  elif [ -f "$src" ]; then
    mkdir "$tmp/src"
    case "$src" in
      *.zip) python3 -c 'import sys, zipfile; zipfile.ZipFile(sys.argv[1]).extractall(sys.argv[2])' "$src" "$tmp/src" ;;
      *.tar.gz|*.tgz|*.tar) tar -xf "$src" -C "$tmp/src" --no-same-owner ;;
      *) die "Not a folder, .zip or .tar.gz: $src" ;;
    esac
    root="$tmp/src"; origin="$(basename "$src")"
  else
    die "Not a URL, folder or archive: $src"
  fi
  local base="$root" found=0 dir name want rel
  [ -n "$sub" ] && { root="$root/$sub"; [ -d "$root" ] || die "No folder $sub in $url"; }
  mapfile -t skills < <(find "$root" -name SKILL.md -not -path '*/node_modules/*' -not -path '*/.git/*' -printf '%h\n' | sort)
  [ ${#skills[@]} -gt 0 ] || die "No SKILL.md found in $src. A skill is a folder with a SKILL.md."
  for dir in "${skills[@]}"; do
    name="$(skill_name "$dir")"
    [ -n "$name" ] || continue
    if [ $# -gt 0 ]; then
      want=0; for w in "$@"; do [ "$w" = "$name" ] || [ "$w" = "$(basename "$dir")" ] && want=1; done
      [ $want = 1 ] || continue
    fi
    rm -rf "$DIR/.$name.new"
    cp -r "$dir" "$DIR/.$name.new"
    rm -rf "$DIR/.$name.new/.git"
    # Keep the license with the skill: its own, else the repository's.
    if ! ls "$DIR/.$name.new" | grep -qi '^licen[cs]e'; then
      lic="$(ls "$base" 2>/dev/null | grep -i '^licen[cs]e' | head -1 || true)"
      [ -n "$lic" ] && cp "$base/$lic" "$DIR/.$name.new/" || echo "  note: $name has no license file; only install skills you may use" >&2
    fi
    rel="${dir#"$base"}"; rel="${rel#/}"
    printf 'Source: %s\nPath: %s\nInstalled: %s\n' "$origin" "${rel:-.}" "$(date -u +%FT%TZ)" > "$DIR/.$name.new/.source"
    rm -rf "$DIR/$name"
    mv "$DIR/.$name.new" "$DIR/$name"
    echo "Installed $name ($(du -sh "$DIR/$name" | cut -f1)) from $origin"
    found=$((found + 1))
  done
  [ $found -gt 0 ] || die "None of the named skills ($*) are in $src. Skills there: $(for d in "${skills[@]}"; do skill_name "$d"; printf ' '; done)"
  index
  sync
}

case "${1:-list}" in
  add) shift; add "$@" ;;
  list) index; cat "$DIR/INDEX.md" ;;
  remove)
    name="${2:?usage: skills.sh remove <skill name>}"
    [[ "$name" =~ ^[a-z0-9._-]+$ ]] && [ -d "$DIR/$name" ] || die "No skill named $name (./skills.sh list)"
    rm -rf "${DIR:?}/$name"; echo "Removed $name"; index; sync ;;
  sync) index; sync ;;
  *) die "usage: skills.sh add <source> [skill ...] | list | remove <name> | sync" ;;
esac
