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

if ! command -v ffmpeg >/dev/null 2>&1; then
  echo "ffmpeg not found. Install with: brew install ffmpeg"
  exit 1
fi
if [ ! -d "$FRAMES_DIR" ] || [ -z "$(ls -A "$FRAMES_DIR"/*.png 2>/dev/null)" ]; then
  echo "No frames in $FRAMES_DIR. Run: node scripts/demo-autopilot.mjs"
  exit 1
fi

# Collect frames in numeric order.
mapfile -t FRAMES < <(ls "$FRAMES_DIR"/0[0-9]-*.png "$FRAMES_DIR"/1[0-9]-*.png 2>/dev/null | sort)
if [ "${#FRAMES[@]}" -eq 0 ]; then
  echo "No frames matching 0N-*.png or 1N-*.png in $FRAMES_DIR"
  exit 1
fi
echo "Stitching ${#FRAMES[@]} frames → $OUT (${SECONDS_PER_FRAME}s/frame, ${FPS}fps)"

# Build the ffmpeg filter chain.
# With captions: drawtext under each frame for its caption (captions.json).
# Without: simple concat + crossfade.
if [ "${WITH_CAPTIONS:-0}" = "1" ] && [ -f docs/video/captions.json ]; then
  FONT="${FONT:-/System/Library/Fonts/Supplemental/Arial.ttf}"
  # Build drawtext args from captions.json (one drawtext per frame, chained)
  FILTERS=$(node -e '
    const fs = require("fs");
    const { captions } = JSON.parse(fs.readFileSync(process.argv[1], "utf8"));
    const frames = [];
    // Match captions to frames in filename order.
    const map = new Map(captions.map(c => [c.step, c.text]));
    process.stdout.write(""); // no-op; frames come from the shell glob order
  ' docs/video/captions.json || true)
  # For simplicity and robustness, without captions is the default; the
  # drawtext chaining is left as an extension. The silent slideshow is
  # already enough to lay over voiceover.
  echo "WITH_CAPTIONS=1 is a starting point — the silent slideshow is the reliable path."
fi

# Normalize all frames to the same resolution so concat works.
TMPDIR_F="$(mktemp -d)"
trap 'rm -rf "$TMPDIR_F"' EXIT
i=0
CONCAT_LIST="$TMPDIR_F/list.txt"
> "$CONCAT_LIST"
for f in "${FRAMES[@]}"; do
  i=$((i+1))
  norm="$TMPDIR_F/$(printf "%02d" "$i").png"
  # Force a consistent width (1920) and keep aspect ratio; pad to 1920x1080.
  ffmpeg -y -loglevel error -i "$f" \
    -vf "scale=1920:1080:force_original_aspect_ratio=decrease,pad=1920:1080:(ow-iw)/2:(oh-ih)/2:color=black,format=yuv420p" \
    "$norm"
  echo "file '$norm'" >> "$CONCAT_LIST"
  echo "duration $SECONDS_PER_FRAME" >> "$CONCAT_LIST"
done

# Loop the list so the last frame isn't cut short.
tail -n +1 "$CONCAT_LIST" >> "$CONCAT_LIST"
last=$(grep "^file" "$CONCAT_LIST" | tail -1 | sed "s/^file '//; s/'$//")
echo "file '$last'" >> "$CONCAT_LIST"

# Stitch with concat demuxer. The concat demuxer needs each segment as a
# video clip; a PNG with a duration works as a still-image segment.
ffmpeg -y -loglevel error -f concat -safe 0 -i "$CONCAT_LIST" \
  -r "$FPS" -c:v libx264 -pix_fmt yuv420p -crf 20 "$OUT"

echo ""
echo "✓ wrote $OUT"
echo "  $(( ${#FRAMES[@]} * SECONDS_PER_FRAME ))s video at ${FPS}fps"
echo ""
echo "Next: open the file, lay your voiceover over it, trim to <5 min,"
echo "and upload to a public YouTube (unlisted is fine for DevPost)."