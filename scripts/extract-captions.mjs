// extract-captions.mjs — reads docs/video/captions.json and writes
// docs/video/captions.lines.txt (one caption per line, in frame order).
// Standalone so the bash stitcher doesn't have to wrestle node -e quoting.
import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

const ROOT = new URL("..", import.meta.url).pathname;
const src = resolve(ROOT, "docs/video/captions.json");
const out = resolve(ROOT, "docs/video/captions.lines.txt");

const j = JSON.parse(readFileSync(src, "utf8"));
const caps = j.captions ?? [];
// Escape single quotes so the caption text survives being embedded in a
// bash drawtext=... filter argument. (We double them; ffmpeg's drawtext
// text= accepts single-quoted strings and treats '' as a literal '.)
const lines = caps.map((c) => String(c.text ?? c.step ?? "").replace(/'/g, "''"));
writeFileSync(out, lines.join("\n") + "\n");
console.log("extracted " + lines.length + " caption lines -> " + out);