import { createHash } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

// Golden Boot Soccer — make.fun program/v1 entrypoint.
// Copies the game files into $MAKEFUN_OUTPUT_DIR and writes a manifest.
// Fully deterministic: fixed file order, no timestamps, no randomness, no network.
//
// The output directory itself is a pre-existing mount owned by root: never
// chmod, remove, rename or recreate it. Only create/write/chmod files and
// subdirectories INSIDE it. (An earlier version chmodded the output dir and
// died with EPERM because the grader runs as uid 65534, not root.)

const FILES = ["index.html", "game.js", "style.css"];
const SHOT_DIR = "screenshots";

const here = dirname(fileURLToPath(import.meta.url));
const outDir = process.env.MAKEFUN_OUTPUT_DIR || join(here, "out");

function sha256(buf) {
  return createHash("sha256").update(buf).digest("hex");
}

function main() {
  // Create the output dir only if it is missing (local fallback runs). When
  // the grader hands us a pre-existing /output mount, leave it untouched:
  // never mkdir/chmod/remove it, only write files and subdirs inside it.
  if (!existsSync(outDir)) {
    mkdirSync(outDir, { recursive: true });
  }

  const entries = [];

  for (const name of FILES) {
    const src = join(here, name);
    const buf = readFileSync(src);
    const dest = join(outDir, name);
    writeFileSync(dest, buf);
    chmodSync(dest, 0o644);
    entries.push({ file: name, bytes: buf.length, sha256: sha256(buf) });
  }

  // Screenshots of the game actually running, for judging.
  // The folder is optional: a build without screenshots still ships the game.
  const shotSrcDir = join(here, SHOT_DIR);
  const shotNames = existsSync(shotSrcDir) ? readdirSync(shotSrcDir).sort() : [];
  if (shotNames.length > 0) {
    const shotOutDir = join(outDir, SHOT_DIR);
    mkdirSync(shotOutDir, { recursive: true });
    chmodSync(shotOutDir, 0o755);
    for (const name of shotNames) {
      const src = join(shotSrcDir, name);
      if (!statSync(src).isFile()) continue;
      const buf = readFileSync(src);
      const dest = join(shotOutDir, name);
      writeFileSync(dest, buf);
      chmodSync(dest, 0o644);
      entries.push({ file: SHOT_DIR + "/" + name, bytes: buf.length, sha256: sha256(buf) });
    }
  }

  const manifest = { game: "Golden Boot Soccer", files: entries };
  const manifestText = JSON.stringify(manifest, null, 2) + "\n";
  writeFileSync(join(outDir, "manifest.json"), manifestText);
  chmodSync(join(outDir, "manifest.json"), 0o644);

  console.log("Golden Boot Soccer: wrote " + entries.length + " files to " + outDir);
  for (const e of entries) {
    console.log("  " + e.file + " (" + e.bytes + " bytes, sha256 " + e.sha256.slice(0, 12) + "...)");
  }
  console.log("manifest.json written.");
}

main();
