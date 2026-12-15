#!/usr/bin/env bash
# Encode the final submission video for the landing page, write its poster and print the
# videos.json entry to paste on the Render disk. See docs/OPERATIONS.md (Landing videos) and #408.
#
# Usage:
#   scripts/encode-landing-video.sh <input.mp4> <slug> [options]
#
# Writes <slug>.mp4 and <slug>.jpg in the current directory. The manifest snippet goes to stdout;
# progress and errors go to stderr. Requires ffmpeg with libx264.

set -euo pipefail

readonly MAX_BYTES=$((60 * 1000 * 1000))
readonly DEFAULT_TITLE='Así funciona Al Tiro'
readonly DEFAULT_POSTER_AT=3

usage() {
  cat <<'EOF'
Usage: scripts/encode-landing-video.sh <input.mp4> <slug> [options]

Encode a landing page video, write its poster and print the videos.json entry.

Required:
  input.mp4             Source video, usually the final master.
  slug                  Output base name, e.g. al-tiro.

Options:
  --title <text>        Manifest title (default: "Así funciona Al Tiro").
  --poster-at <seconds>
                        Time of the poster frame (default: 3).
  --captions <name>     Captions filename to include, e.g. al-tiro.es.vtt.
  -h, --help            Show this help.

Writes <slug>.mp4 and <slug>.jpg in the current directory. The mp4 is H.264 720p,
AAC 128 kbps and faststart, and must not exceed 60 MB. A video shorter than the
poster time uses its first frame. The videos.json snippet goes to stdout;
progress and errors go to stderr.
EOF
}

die() {
  printf 'encode-landing-video: %s\n' "$*" >&2
  exit 1
}

input=''
slug=''
title=$DEFAULT_TITLE
poster_at=$DEFAULT_POSTER_AT
captions=''

while [ "$#" -gt 0 ]; do
  case "$1" in
    -h|--help)
      usage
      exit 0
      ;;
    --title)
      [ "$#" -ge 2 ] || die "--title needs a value"
      title=$2
      shift 2
      ;;
    --title=*)
      title=${1#*=}
      shift
      ;;
    --poster-at)
      [ "$#" -ge 2 ] || die "--poster-at needs a value in seconds"
      poster_at=$2
      shift 2
      ;;
    --poster-at=*)
      poster_at=${1#*=}
      shift
      ;;
    --captions)
      [ "$#" -ge 2 ] || die "--captions needs a filename"
      captions=$2
      shift 2
      ;;
    --captions=*)
      captions=${1#*=}
      shift
      ;;
    --)
      shift
      while [ "$#" -gt 0 ]; do
        if [ -z "$input" ]; then
          input=$1
        elif [ -z "$slug" ]; then
          slug=$1
        else
          die "too many arguments: $1"
        fi
        shift
      done
      ;;
    -*)
      die "unknown option: $1 (try --help)"
      ;;
    *)
      if [ -z "$input" ]; then
        input=$1
      elif [ -z "$slug" ]; then
        slug=$1
      else
        die "too many arguments: $1"
      fi
      shift
      ;;
  esac
done

if [ -z "$input" ] || [ -z "$slug" ]; then
  usage >&2
  exit 2
fi

[ -f "$input" ] || die "input video not found: $input"
[ -r "$input" ] || die "input video is not readable: $input"

# The slug becomes a bare filename in the manifest: letters, digits, dot, underscore or hyphen,
# always starting with a letter or digit, with no ".." anywhere (the contracts schema rejects it).
if [[ ! "$slug" =~ ^[A-Za-z0-9]([A-Za-z0-9._-]*[A-Za-z0-9_-])?$ ]] || [[ "$slug" == *..* ]]; then
  die "slug must be a bare base name such as al-tiro (letters, digits, dot, underscore or hyphen)"
fi

if [ -z "$(printf '%s' "$title" | tr -d '[:space:]')" ]; then
  die "--title must not be blank"
fi
if [[ "$title" =~ [[:cntrl:]] ]]; then
  die "--title must be a single line without control characters"
fi

if [[ ! "$poster_at" =~ ^[0-9]+([.][0-9]+)?$ ]]; then
  die "--poster-at must be a number of seconds, e.g. 3 or 2.5"
fi

if [ -n "$captions" ]; then
  if [[ ! "$captions" =~ ^[A-Za-z0-9][A-Za-z0-9._-]*[.]vtt$ ]] || [[ "$captions" == *..* ]]; then
    die "--captions must be a bare .vtt filename such as al-tiro.es.vtt"
  fi
fi

video="${slug}.mp4"
poster="${slug}.jpg"

if [ -e "$video" ] && [ "$input" -ef "$video" ]; then
  die "input and output are the same file: $input. Move the source or use another slug"
fi

if ! command -v ffmpeg >/dev/null 2>&1; then
  die "ffmpeg was not found in PATH. Install ffmpeg (with libx264) and run the script again"
fi

workdir=''
cleanup() {
  if [ -n "$workdir" ] && [ -d "$workdir" ]; then
    rm -rf -- "$workdir"
  fi
}
trap cleanup EXIT

if ! workdir=$(mktemp -d ./.encode-landing-video.XXXXXX); then
  die "could not create a temporary directory in $(pwd)"
fi

# The poster comes first, before the slow encode. A time past the end of a short video falls back
# to the first frame instead of failing the whole publish.
extract_poster() {
  local at=$1
  rm -f "$workdir/poster.jpg"
  ffmpeg -hide_banner -loglevel error -nostdin -ss "$at" -i "$input" \
    -frames:v 1 -vf 'scale=-2:720' -q:v 2 "$workdir/poster.jpg" >/dev/null 2>&1
  [ -s "$workdir/poster.jpg" ]
}

printf 'Extracting the poster frame at %ss...\n' "$poster_at" >&2
if ! extract_poster "$poster_at"; then
  printf 'Poster frame at %ss is past the end of %s; using the first frame.\n' \
    "$poster_at" "$input" >&2
  if ! extract_poster 0; then
    die "could not extract a poster frame from $input"
  fi
fi

printf 'Encoding %s to %s...\n' "$input" "$video" >&2
if ! ffmpeg -hide_banner -loglevel error -nostdin -i "$input" \
  -vf 'scale=-2:720' \
  -c:v libx264 -preset slow -crf 26 -pix_fmt yuv420p \
  -c:a aac -b:a 128k \
  -movflags +faststart \
  "$workdir/video.mp4"; then
  die "ffmpeg could not encode $input. Check that it contains a video stream and that libx264 is available"
fi

bytes=$(wc -c < "$workdir/video.mp4" | tr -d '[:space:]')
if [ "$bytes" -gt "$MAX_BYTES" ]; then
  size_mb=$(awk -v bytes="$bytes" 'BEGIN { printf "%.1f", bytes / 1000000 }')
  die "encoded video is ${size_mb} MB, over the 60 MB limit. Shorten or downscale the source and run again"
fi

mv -f -- "$workdir/video.mp4" "$video"
mv -f -- "$workdir/poster.jpg" "$poster"
printf 'Wrote %s and %s.\n' "$video" "$poster" >&2

# The manifest is JSON: escape the only two characters a single-line title can carry that JSON
# strings cannot copy verbatim. Control characters were rejected above.
escaped_title=$(printf '%s' "$title" | sed -e 's/\\/\\\\/g' -e 's/"/\\"/g')
printf '[\n  {\n    "title": "%s",\n    "file": "%s",\n    "poster": "%s"' \
  "$escaped_title" "$video" "$poster"
if [ -n "$captions" ]; then
  printf ',\n    "captions": "%s"' "$captions"
fi
printf '\n  }\n]\n'
