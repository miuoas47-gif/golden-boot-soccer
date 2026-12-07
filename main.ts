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

  // Dossier: the file this bounty's judge compares entries by. Built from the
  // game facts verified in game.js / index.html, plus the manifest entries.
  // Fixed key order, deterministic, no timestamps, no randomness, no network.
  const shotOrder = [
    "screenshots/title.png",
    "screenshots/gameplay.png",
    "screenshots/goal.png",
    "screenshots/fulltime.png",
  ];
  const dossier = {
    title: "Golden Boot Soccer",
    competition: "best-soccer-game-20261207-1600",
    description: "6-a-side arcade soccer: Golden Boot FC (blue) take on Rival Rovers (red) in fast 90-second matches.",
    how_to_play: "Move with arrow keys or WASD, Space to shoot, X to pass, P to pause, R to restart, M to mute. Score more goals than Rival Rovers before the 90-second clock runs out.",
    features: [
      "6-a-side teams (goalkeeper, 2 defenders, 1 midfielder, 2 forwards) - Golden Boot FC in blue vs Rival Rovers in red",
      "960x540 canvas with a striped grass pitch, penalty boxes and nets",
      "90-second matches; most goals wins",
      "Arrow keys or WASD to move, Space to shoot, X to pass, P to pause, R to restart, M to mute",
      "Three difficulties (easy, normal, hard) scaling AI speed, shot power and shoot chance",
      "Goalkeeper AI that holds the line, tracks the ball and clears danger",
      "Tackling in both directions - either team can poke the ball loose",
      "Goal celebrations with 90-particle confetti and a floating '+1'",
      "WebAudio sound effects (kick, pass, goal, whistle) that start only after a user gesture",
      "Title, pause and full-time screens",
      "No external assets - all art is drawn on canvas and all sound is synthesized",
    ],
    files: entries.map((e) => ({ name: e.file, bytes: e.bytes, sha256: e.sha256 })),
    screenshots: shotOrder.filter((f) => entries.some((e) => e.file === f)),
    run_instructions: "Open index.html in any modern browser - no build step, no server and no external assets. main.ts copies index.html, game.js and style.css plus the screenshots, manifest.json and this dossier.json into $MAKEFUN_OUTPUT_DIR.",
  };

  const dossierText = JSON.stringify(dossier, null, 2) + "\n";
  writeFileSync(join(outDir, "dossier.json"), dossierText);
  chmodSync(join(outDir, "dossier.json"), 0o644);

  console.log("Golden Boot Soccer: wrote " + entries.length + " files to " + outDir);
  for (const e of entries) {
    console.log("  " + e.file + " (" + e.bytes + " bytes, sha256 " + e.sha256.slice(0, 12) + "...)");
  }
  console.log("manifest.json written.");
}

main();
