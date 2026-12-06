# Atlas — Demo Video Pipeline

This is the mechanical half of the division of labor for the Codegeist 2026
demo video. The agent drives the throwaway Chrome through the exact human
demo via CDP, capturing one PNG frame per key state. You do the voiceover
and final edit.

## Pipeline

```
throwaway Chrome (port 9229, logged in as you)
   │
   ├── scripts/demo-autopilot.mjs  →  docs/video/frames/0N-*.png
   │                                  (one frame per demo beat)
   │
   ├── bash scripts/demo-stitch.sh  →  docs/video/atlas-demo-raw.mp4
   │                                   (silent slideshow, 5s/frame)
   │
   └── YOU: open atlas-demo-raw.mp4 in an editor,
            lay voiceover, trim to <5 min,
            export, upload to YouTube (unlisted),
            paste the link into DevPost.
```

## Prerequisites

| What | How |
| --- | --- |
| Throwaway Chrome on `127.0.0.1:9229` | The profile already exists at `/private/var/folders/…/T/opencode/chrome_cdp_throwaway`. Start it with: `"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" --user-data-dir=/private/var/folders/13/hptm7dt95psgf3y_8ktd8d980000gn/T/opencode/chrome_cdp_throwaway --remote-debugging-port=9229 --no-first-run --no-default-browser-check` |
| Logged in as you | Open `https://one-atlas-cdgn.atlassian.net` in that Chrome and log in (once). The session persists in the throwaway profile. |
| App installed | `npx --yes @forge/cli@16.0.0 deploy --non-interactive -e development` (already done at v3.17). |
| Demo data present | `TD-2` / `TD-3` / `TD-4` + `TD-3 Blocks TD-4` (already present). |
| ffmpeg | `brew install ffmpeg` (needed only for `demo-stitch.sh`; the frame capture itself needs no deps). |

## The autonomous run (single command)

```bash
cd codegeist2026
node scripts/run-demo.mjs
```

That single command drives steps 1-4 with **zero human clicks**:

1. **Ensure Chrome** — if the throwaway Chrome isn't on `127.0.0.1:9229`,
   it launches it (TCC-free; only needs a one-time Screen-Recording grant
   if macOS prompts — the CDP path itself doesn't need it).
2. **Reload + wait** — CDP `Page.reload` on the `/browse/TD-3` tab (no
   osascript / no System Events / no keychain), then waits up to 45 s for
   the Atlas panel to hydrate.
3. **Autopilot** — `node scripts/demo-autopilot.mjs` captures the 9 framed
   beats + `captions.json`.
4. **Stitch** — `bash scripts/demo-stitch.sh` → `docs/video/atlas-demo-raw.mp4`
   (1080p H.264, captions burned in).

It ends with a **handoff** reminding you of steps 5-6 (voiceover + YouTube
+ DevPost), which stay with you by design.

To run the pieces by hand instead:
- `node scripts/demo-autopilot.mjs`  (the CDP frame capture)
- `bash scripts/demo-stitch.sh`       (the ffmpeg slideshow)

## The human pass

1. `bash scripts/demo-stitch.sh` → `atlas-demo-raw.mp4`.
   - **Captions on by default** (`WITH_CAPTIONS=1`): each frame shows its
     narration beat burned in at the bottom (drawtext from
     `captions.json` via `scripts/extract-captions.mjs`). The raw cut is
     watchable with no voiceover.
   - `WITH_CAPTIONS=0 bash scripts/demo-stitch.sh` for a clean frame
     (no text) if you'll add subtitles in your editor.
   - Tunables: `SECONDS_PER_FRAME` (default 5), `FPS` (default 24).
2. Open `atlas-demo-raw.mp4` in your editor (CapCut, Final Cut, whatever).
3. Lay voiceover using `captions.json` as your teleprompter.
4. Trim to <5 min. The beats are already cut at the right moments —
   you're just adding words and a little pacing.
5. Export 1080p H.264.
6. Upload to YouTube (unlisted is fine), paste the URL into DevPost.

## What this rig will NOT do (be honest about scope)

- **Screen-record while it clicks.** That needs macOS TCC
  "Screen Recording" permission for the terminal / node process, which is
  a user-facing gate I can't bypass without you clicking "Allow" in
  System Settings → Privacy & Security → Screen Recording. The frame
  capture via CDP `Page.captureScreenshot` is the CDP-side equivalent and
  needs no TCC — that's what this rig uses.
- **Produce a polished video.** The stitched output is a silent slideshow
  (deliberately — a slideshow under voiceover is enough for DevPost).
- **Upload to YouTube / DevPost.** Those are your accounts and your
  submission. I won't operate them autonomously.

## Failure modes and honest fallbacks

| Failure | What you'll see | Fallback |
| --- | --- | --- |
| Panel doesn't render | exit 3 + reference frame saved | Cmd-R in throwaway Chrome, re-run. If it still doesn't render, the app's not installed — `npx @forge/cli install …`. |
| A skill times out (>90–120 s) | the step throws, frames before it are saved | Re-run; the panel state is idempotent. |
| Ship-it gate click doesn't register | button text doesn't flip | Click manually in the throwaway Chrome, then re-run from step 6. |
| CDP endpoint gone | exit 2 | Restart the throwaway Chrome (command above). |

## Files

- `scripts/demo-autopilot.mjs` — the CDP driver (read-only w.r.t. your main Chrome)
- `scripts/demo-stitch.sh` — ffmpeg slideshow stitcher
- `docs/video/frames/` — captured PNGs
- `docs/video/captions.json` — narration beats
- `docs/video/atlas-demo-raw.mp4` — the stitched silent cut (after stitch)