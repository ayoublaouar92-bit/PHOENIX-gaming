import esbuild from "esbuild";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const root = path.join(__dirname, "..");
const dist = path.join(root, "dist");
const src = path.join(root, "src");

fs.mkdirSync(dist, { recursive: true });

await esbuild.build({
  entryPoints: [path.join(src, "main.ts")],
  bundle: true,
  platform: "node",
  target: "node20",
  outfile: path.join(dist, "main.js"),

  // IMPORTANT: keep Electron imports as runtime externals
  // so esbuild doesn't bundle the npm "electron" package.
  external: ["electron"],
});

await esbuild.build({
  entryPoints: [path.join(src, "preload.ts")],
  bundle: true,
  platform: "node",
  target: "node20",
  outfile: path.join(dist, "preload.js"),

  // IMPORTANT: keep Electron imports as runtime externals
  external: ["electron"],
});


// Copy kiosk UI documents.
fs.copyFileSync(path.join(src, "noxus-arena-emblem.jpeg"), path.join(dist, "noxus-arena-emblem.jpeg"));
fs.copyFileSync(path.join(src, "ui.html"), path.join(dist, "ui.html"));
fs.copyFileSync(path.join(src, "warning.html"), path.join(dist, "warning.html"));
fs.copyFileSync(path.join(src, "hud.html"), path.join(dist, "hud.html"));
fs.copyFileSync(path.join(src, "audio.html"), path.join(dist, "audio.html"));
fs.copyFileSync(path.join(src, "setup.html"), path.join(dist, "setup.html"));

const soundsSrc = path.join(src, "sounds");
const soundsDist = path.join(dist, "sounds");
fs.mkdirSync(soundsDist, { recursive: true });
if (fs.existsSync(soundsSrc)) {
  for (const file of fs.readdirSync(soundsSrc)) {
    if (!file.toLowerCase().endsWith(".mp3")) continue;
    fs.copyFileSync(path.join(soundsSrc, file), path.join(soundsDist, file));
  }
}

console.log("Built kiosk to dist/");
