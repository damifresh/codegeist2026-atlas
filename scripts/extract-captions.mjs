// extract-captions.mjs — reads docs/video/captions.json and writes
// docs/video/captions.lines.txt (one caption per line, in frame order).
// Standalone so the bash stitcher doesn't have to wrestle node -e quoting.
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

// Resolve paths relative to THIS file's real location, so a working
// directory with spaces in it (e.g. "forge 4") works. fileURLToPath
// percent-decodes the import URL correctly; path.resolve from the
// script's own directory then avoids any "file://" re-encoding.
const scriptPath = fileURLToPath(import.meta.url);           // .../codegeist2026/scripts/extract-captions.mjs
const rootDir = path.resolve(path.dirname(scriptPath), ".."); // .../codegeist2026
const src = path.join(rootDir, "docs", "video", "captions.json");
const out = path.join(rootDir, "docs", "video", "captions.lines.txt");

const j = JSON.parse(readFileSync(src, "utf8"));
const caps = j.captions ?? [];
// No escaping needed: the stitcher burns captions via drawtext's
// textfile= (one line per frame), which reads the file raw — apostrophes,
// em-dashes, and other punctuation pass through untouched. (An earlier
// version escaped ' -> '' for drawtext text='...', which would now show
// literal double apostrophes in the burned-in subtitle.)
const lines = caps.map((c) => String(c.text ?? c.step ?? ""));
writeFileSync(out, lines.join("\n") + "\n");
console.log("extracted " + lines.length + " caption lines -> " + out);