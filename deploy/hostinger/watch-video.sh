#!/usr/bin/env bash
# Turn a video into text the server technician can read:
#   ./watch-video.sh <video file | video URL> [language code, e.g. en or hi]
# For a link (YouTube and the other sites yt-dlp knows) it saves the title, channel, date and description and uses the
# video's own subtitles when it has them. Otherwise it transcribes the speech with whisper.cpp (through HyperFrames).
# Writes <name>.info.txt and <name>.transcript.txt next to the video (links go to /var/lib/relaydock/uploads/links-*)
# and prints them. Runs in the studio image (./enable-studio.sh installs it); nothing is uploaded anywhere.
# It reads what is said, not the picture: something only shown on screen is not in the transcript.
set -euo pipefail
src="${1:?usage: watch-video.sh <video file | URL> [language]}"
lang="${2:-}"
image="${RD_STUDIO_IMAGE:-relaydock/workspace-studio:latest}"
uploads="${RD_UPLOADS_DIR:-/var/lib/relaydock/uploads}"
cache="${RD_CACHE_DIR:-/var/lib/relaydock/cache}/studio-home"
if ! docker image inspect "$image" >/dev/null 2>&1; then
  echo "The studio image ($image) is not on this server. Install it with ./enable-studio.sh (about 3 GB), then run this again." >&2
  exit 2
fi
if [[ "$src" =~ ^https?:// ]]; then
  dir="$uploads/links-$(date +%Y%m%d-%H%M%S)"
  name="video"
else
  [ -f "$src" ] || { echo "No such file: $src" >&2; exit 2; }
  dir="$(cd "$(dirname "$src")" && pwd)"
  name="$(basename "$src")"
fi
mkdir -p "$dir" "$cache"
# The studio image runs as uid 1000; whisper.cpp and its models are built/downloaded once into the cache.
chown 1000:1000 "$dir"
chown -R 1000:1000 "$cache"
chmod 700 "$cache"
docker run --rm -i --user 1000:1000 --network bridge \
  -e HOME=/workspace -e HYPERFRAMES_NO_TELEMETRY=1 -e DO_NOT_TRACK=1 \
  -e SRC="$src" -e NAME="$name" -e LANG_CODE="$lang" \
  -v "$dir":/work -v "$cache":/workspace -w /work \
  "$image" bash -s <<'IN_CONTAINER'
set -euo pipefail
export PATH="/workspace/.npm-global/bin:/opt/bun/bin:$PATH"
info="$NAME.info.txt"; out="$NAME.transcript.txt"
vtt_to_text() { # subtitles -> plain lines, without timings, tags or the rolling repeats of auto-captions
  python3 -c '
import re, sys
seen, lines = set(), []
for line in open(sys.argv[1], encoding="utf-8", errors="replace"):
    line = re.sub(r"<[^>]+>", "", line).strip()
    if not line or "-->" in line or line.startswith(("WEBVTT", "Kind:", "Language:", "NOTE")) or line.isdigit():
        continue
    if line not in seen:
        seen.add(line); lines.append(line)
print("\n".join(lines))' "$1"
}
media="$NAME"
if [[ "$SRC" =~ ^https?:// ]]; then
  subs="en.*,en"; [ -n "$LANG_CODE" ] && subs="$LANG_CODE.*,$LANG_CODE,$subs"
  yt() { yt-dlp --js-runtimes node --no-playlist "$@"; }
  yt --skip-download --write-subs --write-auto-subs --sub-langs "$subs" --sub-format vtt \
    --print-to-file $'%(title)s\nChannel: %(channel)s\nDate: %(upload_date)s\nURL: %(webpage_url)s\nLength: %(duration_string)s\n\n%(description)s\n\nChapters: %(chapters)s' "$info" \
    -o "video.%(ext)s" "$SRC" >/dev/null 2>yt.log || true
  sub="$(ls video*.vtt 2>/dev/null | head -1 || true)"
  if [ -n "$sub" ]; then
    vtt_to_text "$sub" > "$out" && rm -f video*.vtt
    echo "(from the video's subtitles: $sub)" >&2
  else
    echo "No subtitles: downloading the audio to transcribe it..." >&2
    if ! yt -x --audio-format m4a -o "video.%(ext)s" "$SRC" >/dev/null 2>>yt.log; then
      grep -h ERROR yt.log | tail -2 >&2
      echo "Could not download this video from the server (sites like YouTube often refuse server addresses)." >&2
      echo "Ask the user to download it on their phone or computer and attach the file in this chat instead." >&2
      exit 3
    fi
    media="video.m4a"
  fi
fi
if [ ! -s "$out" ]; then
  ffmpeg -nostdin -loglevel error -y -i "$media" -vn -ac 1 -ar 16000 "$NAME.audio.wav"
  model=small; [ -z "$LANG_CODE" ] || [ "$LANG_CODE" = en ] && model=small.en
  [ -n "$LANG_CODE" ] && [ "$LANG_CODE" != en ] && langarg=(--language "$LANG_CODE") || langarg=()
  echo "Transcribing with whisper.cpp ($model); the first run downloads the model (about 0.5 GB)..." >&2
  mkdir -p /tmp/hf && cd /tmp/hf
  hyperframes transcribe "/work/$NAME.audio.wav" --dir /tmp/hf --engine whisper --model "$model" "${langarg[@]}" --to srt --output "/work/$NAME.srt" >&2
  cd /work && vtt_to_text "$NAME.srt" > "$out" && rm -f "$NAME.audio.wav" "$NAME.srt"
fi
IN_CONTAINER
rm -f "$dir/yt.log"
for f in "$dir/$name.info.txt" "$dir/$name.transcript.txt"; do
  [ -s "$f" ] || continue
  echo "===== $f"
  cat "$f"
  echo
done
