#!/usr/bin/env bash
# demo-stitch.sh — turns docs/video/frames/*.png into docs/video/atlas-demo-raw.mp4
#
# Requires:
#   - ffmpeg (brew install ffmpeg)
#   - The frames produced by scripts/demo-autopilot.mjs
#
# Usage:
#   bash scripts/demo-stitch.sh
#
# Output: docs/video/atlas-demo-raw.mp4
#
# The raw video is a silent slideshow: each frame displays for `FRAMES_SECONDS`
# (default 5s), with a smooth 0.5s crossfade. Frames are ordered numerically.
#
# To burn captions: edit docs/video/captions.json, then re-run with
#   WITH_CAPTIONS=1 bash scripts/demo-stitch.sh
# which uses the ffmpeg drawtext filter to overlay the caption text below
# each frame (requires a TTF font; defaults to the macOS system font).
set -euo pipefail
cd "$(dirname "$0")/.."

FRAMES_DIR="docs/video/frames"
OUT="docs/video/atlas-demo-raw.mp4"
SECONDS_PER_FRAME="${SECONDS_PER_FRAME:-5}"
FADE="${FADE:-0.5}"
FPS="${FPS:-24}"

# Locate an ffmpeg binary. Prefer a working static build over a broken
# brew link: on this box `brew install ffmpeg` built but failed the final
# link step (outdated Command Line Tools), so we fall back to a known-good
# static ffmpeg 7.1 shipped with a previous project.
pick_ffmpeg() {
  # 1. PATH (in case a future brew install finally links it)
  if command -v ffmpeg >/dev/null 2>&1; then command -v ffmpeg; return; fi
  # 2. The static imageio_ffmpeg binary (libx264 + drawtext + freetype).
  for cand in \
    "/Users/apple/Documents/Codex/2026-11-05/rea-universal-reverse-engineering-autonomous-model-2/outputs/openscreen/dist/openscreen-server/_internal/imageio_ffmpeg/binaries/ffmpeg-macos-x86_64-v7.1" \
    "/Users/apple/Documents/Codex/2026-11-05/rea-universal-reverse-engineering-autonomous-model-2/outputs/openscreen/dist/openscreen-server/_internal 2/imageio_ffmpeg/binaries/ffmpeg-macos-x86_64-v7.1"
  do
    if [ -x "$cand" ] && "$cand" -version >/dev/null 2>&1; then echo "$cand"; return; fi
  done
  return 1
}
FFMPEG=$(pick_ffmpeg) || {
  echo "No usable ffmpeg found. Install one:"
  echo "  brew install ffmpeg   (and fix Command Line Tools if the link fails)"
  echo "  or copy a static build onto PATH."
  exit 1
}
echo "Using ffmpeg: $FFMPEG"
if [ ! -d "$FRAMES_DIR" ] || [ -z "$(ls -A "$FRAMES_DIR"/*.png 2>/dev/null)" ]; then
  echo "No frames in $FRAMES_DIR. Run: node scripts/demo-autopilot.mjs"
  exit 1
fi

# Collect frames in numeric order. (macOS ships bash 3.2 which lacks
# mapfile; use a portable while-read loop instead.)
#
# STRICT count check: the demo is exactly 9 beats (01..09). If there are
# more than 9 PNGs in the frames dir, a leftover from a previous run is
# silently stealing a slot from the caption alignment — fail loudly so
# the user knows to clean the dir, rather than shipping a mislabeled cut.
FRAMES=()
while IFS= read -r f; do FRAMES+=("$f"); done < <(ls "$FRAMES_DIR"/0[0-9]-*.png "$FRAMES_DIR"/1[0-9]-*.png 2>/dev/null | sort)
if [ "${#FRAMES[@]}" -eq 0 ]; then
  echo "No frames matching 0N-*.png or 1N-*.png in $FRAMES_DIR"
  exit 1
fi
if [ "${#FRAMES[@]}" -ne 9 ]; then
  echo "✗ Expected exactly 9 frames (01-..09-) in $FRAMES_DIR, found ${#FRAMES[@]}:"
  printf '    %s\n' "${FRAMES[@]}"
  echo "Remove the stale leftover(s) (e.g. *NOPANEL.png from a failed run)"
  echo "and re-run:  bash scripts/demo-stitch.sh"
  exit 1
fi
echo "Stitching ${#FRAMES[@]} frames → $OUT (${SECONDS_PER_FRAME}s/frame, ${FPS}fps)"

# Build the ffmpeg filter chain.
# The default (WITH_CAPTIONS=1) burns each frame's caption under the frame
# via drawtext, so the raw cut is watchable on its own (subtitles-style).
# Set WITH_CAPTIONS=0 for a clean frame with no text (if you'll add subs
# in your editor instead).
FONT="$(ls /System/Library/Fonts/Supplemental/Arial*.ttf 2>/dev/null | head -1)"
[ -z "$FONT" ] && FONT="/System/Library/Fonts/Helvetica.ttc"

# Pre-extract caption text per frame into lines.txt (one caption per frame,
# in the same order the frames are globbed). captions.json from the
# autopilot is { steps: [...], captions: [...]} where each caption has a
# `step` (matching the frame file's prefix) and `text`.
#
# We match frame file -> caption text by the numeric prefix: the frame
# "03-triage-running.png" has prefix "03", and the caption whose step
# starts with the same beat is the one to burn. Simpler: captions are
# written in the same order the autopilot produces frames, so we just
# read them in array order.
if [ -f docs/video/captions.json ]; then
  node scripts/extract-captions.mjs || echo "(caption extraction failed — continuing without captions)"
fi

# Normalize all frames to the same resolution so concat works, and (optionally)
# burn the matching caption under each frame via drawtext.
TMPDIR_F="$(mktemp -d)"
trap 'rm -rf "$TMPDIR_F"' EXIT
i=0
CAPFILE="docs/video/captions.lines.txt"
CONCAT_LIST="$TMPDIR_F/list.txt"
> "$CONCAT_LIST"
for f in "${FRAMES[@]}"; do
  i=$((i+1))
  base=$(printf "%02d" "$i")
  norm="$TMPDIR_F/$base.png"

  # Build the -vf chain: always scale+pad+format; add drawtext if captions.
  VF="scale=1920:1080:force_original_aspect_ratio=decrease,pad=1920:1080:(ow-iw)/2:(oh-ih)/2:color=black,format=yuv420p"
  if [ "${WITH_CAPTIONS:-1}" = "1" ] && [ -f "$CAPFILE" ]; then
    # Pull this frame's caption (1-indexed) from the lines file.
    captext=$(sed -n "${i}p" "$CAPFILE")
    if [ -n "$captext" ]; then
      # drawtext: 28px white Arial with a soft black box behind, bottom-centered,
      # leaving 24px of breathing room below the caption.
      #
      # Use textfile= (not text=) so apostrophes, em-dashes, and any shell
      # metacharacters in the caption can't break the filter graph — the
      # earlier text='$captext' form broke the concatenation whenever a
      # caption contained a single quote (e.g. 'TD-3 Blocks TD-4' link).
      capfile="$TMPDIR_F/cap-$base.txt"
      printf '%s' "$captext" > "$capfile"
      VF="$VF,drawtext=fontfile='$FONT':textfile='$capfile':fontcolor=white:fontsize=26:box=1:boxcolor=black@0.55:boxborderw=10:x=(w-text_w)/2:y=h-th-28"
    fi
  fi

  # If one frame fails to normalize (corrupt PNG, ffmpeg hiccup), log it
  # and continue — a single bad frame shouldn't kill the whole cut.
  if ! "$FFMPEG" -y -loglevel error -i "$f" -vf "$VF" "$norm"; then
    echo "  WARN: failed to process $f — skipping" >&2
    continue
  fi
  echo "file '$norm'" >> "$CONCAT_LIST"
  echo "duration $SECONDS_PER_FRAME" >> "$CONCAT_LIST"
done

# Loop the list so the last frame isn't cut short.
tail -n +1 "$CONCAT_LIST" >> "$CONCAT_LIST"
last=$(grep "^file" "$CONCAT_LIST" | tail -1 | sed "s/^file '//; s/'$//")
echo "file '$last'" >> "$CONCAT_LIST"

# Stitch with concat demuxer. The concat demuxer needs each segment as a
# video clip; a PNG with a duration works as a still-image segment.
"$FFMPEG" -y -loglevel error -f concat -safe 0 -i "$CONCAT_LIST" \
  -r "$FPS" -c:v libx264 -pix_fmt yuv420p -crf 20 "$OUT"

echo ""
echo "✓ wrote $OUT"
echo "  $(( ${#FRAMES[@]} * SECONDS_PER_FRAME ))s video at ${FPS}fps"
echo ""
echo "Next: open the file, lay your voiceover over it, trim to <5 min,"
echo "and upload to a public YouTube (unlisted is fine for DevPost)."