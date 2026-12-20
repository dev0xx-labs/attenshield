#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const EXT_DIR = path.resolve(__dirname, "../extension");

function fail(msg) {
  console.error(`ERROR: ${msg}`);
  process.exit(1);
}

const manifestPath = path.join(EXT_DIR, "manifest.json");
if (!fs.existsSync(manifestPath)) fail("Missing extension/manifest.json");

const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
if (manifest.manifest_version !== 3) fail("manifest_version must be 3");

const requiredFiles = new Set([
  "popup.css",
  "lib/stats.js",
  "lib/default-blocklist.json",
  "lib/default-blocklist-migration.js",
  "fonts/Geist.woff2",
  "fonts/GeistMono.woff2",
  "fonts/OFL.txt",
  manifest.background?.service_worker,
  manifest.action?.default_popup,
  manifest.side_panel?.default_path?.split("?")[0],
  "popup.js",
  ...Object.values(manifest.icons || {}),
  ...Object.values(manifest.action?.default_icon || {}),
]);

for (const cs of manifest.content_scripts || []) {
  for (const js of cs.js || []) requiredFiles.add(js);
  for (const css of cs.css || []) requiredFiles.add(css);
  for (const m of cs.matches || []) {
    if (!/^https:\/\/(x|twitter)\.com\/\*/.test(m)) {
      fail(`Unexpected content_script match pattern in production manifest: ${m}`);
    }
  }
}

for (const rel of requiredFiles) {
  if (!rel) continue;
  const full = path.join(EXT_DIR, rel);
  if (!fs.existsSync(full)) fail(`Missing required file: ${rel}`);
}

// Chrome needs an exact raster for each toolbar and HiDPI scale.
for (const size of [16, 24, 32, 48, 128]) {
  for (const icons of [manifest.icons, manifest.action?.default_icon]) {
    const rel = icons?.[size];
    if (!rel) fail(`Missing ${size}px icon registration`);
    const png = fs.readFileSync(path.join(EXT_DIR, rel));
    if (png.length < 24 || png.subarray(0, 8).toString("hex") !== "89504e470d0a1a0a" ||
        png.readUInt32BE(16) !== size || png.readUInt32BE(20) !== size) {
      fail(`Icon ${rel} must be a ${size}x${size} PNG`);
    }
  }
}

// Verify JS syntax and ensure zero TellrBot / auth / backend remnants
const forbiddenPatterns = [
  /\b(?:hideMode|blockedNames|BLOCKED_NAMES|resetDefaultsBtn|clearCacheBtn|subTabNames)\b/,
  /xs-(?:peek-btn|placeholder-bar)/,
  /tellr\.bot/i,
  /tellr/i,
  /accessToken/i,
  /auth_bridge/i,
  /localhost:8000/i,
  /localhost:5173/i,
  /i\.ibb\.co/i,
];

function walkFiles(dir) {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walkFiles(full));
    else out.push(full);
  }
  return out;
}

const allFiles = walkFiles(EXT_DIR);
for (const file of allFiles) {
  const rel = path.relative(EXT_DIR, file);
  if (file.endsWith(".js")) {
    execFileSync(process.execPath, ["--check", file], { stdio: "inherit" });
  }
  if (/\.(js|json|html|css)$/.test(file)) {
    const content = fs.readFileSync(file, "utf8");
    for (const pat of forbiddenPatterns) {
      if (pat.test(content)) {
        fail(`Forbidden legacy or unsupported string ${pat} found in extension/${rel}`);
      }
    }
  }
}

console.log(`Extension validated cleanly (${allFiles.length} files in extension/).`);
