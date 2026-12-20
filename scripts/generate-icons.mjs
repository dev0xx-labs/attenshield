#!/usr/bin/env node
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ICONS_DIR = path.resolve(__dirname, "../extension/icons");

function findChromiumBinary() {
  const candidates = [
    process.env.CHROME_PATH,
    "/usr/bin/google-chrome",
    path.join(
      os.homedir(),
      ".cache/ms-playwright/chromium-1148/chrome-linux/chrome"
    ),
    "/snap/bin/chromium",
    "/usr/bin/chromium",
    "/usr/bin/chromium-browser",
  ].filter(Boolean);
  for (const bin of candidates) {
    if (fs.existsSync(bin)) return bin;
  }
  throw new Error("No Chromium/Chrome binary found to render SVG icons.");
}

/**
 * Bespoke Attenshield geometric mark:
 * Obsidian machined tile + cool-silver open-aperture faceted shield +
 * collinear cool-silver blade & pale champagne-gold orbital sweep.
 */
export function buildIconSvg(size) {
  const isTiny = size <= 16;
  const isMid = size <= 48 && size > 16;

  const shieldStroke = isTiny ? 3.8 : isMid ? 2.75 : 2.35;
  const rimStroke = isTiny ? 2.0 : isMid ? 1.4 : 1.15;
  const rx = isTiny ? 12 : 13;
  const gapStroke = isTiny ? 4.6 : 3.6;

  // Slightly wider shield footprint at 16px for crisp toolbar legibility
  const shieldPath = isTiny
    ? "M 41.2 12.2 L 32 9.2 L 12.5 15.2 L 12.5 34.0 C 12.5 44.6, 20.8 51.4, 32 55.4 C 43.2 51.4, 51.5 44.6, 51.5 34.0 L 51.5 24.0"
    : "M 40.4 13.8 L 32 11.2 L 15.2 16.4 L 15.2 33.2 C 15.2 43.2, 22.2 49.4, 32 53.2 C 41.8 49.4, 48.8 43.2, 48.8 33.2 L 48.8 24.4";

  // 100% collinear precision silver blade (\)
  const silverBlade = isTiny
    ? "M 20.6 20.4 L 25.8 20.4 L 43.6 43.2 L 38.4 43.2 Z"
    : "M 21.8 21.2 L 26.0 21.2 L 42.6 42.4 L 38.4 42.4 Z";

  // Tapered pale champagne-gold orbital sweep (/) exiting the upper-right aperture
  const goldSweep = isTiny
    ? "M 19.2 43.4 C 26.8 35.0, 36.2 25.8, 52.4 13.4 C 40.2 27.2, 31.4 36.0, 24.6 43.4 Z"
    : "M 20.4 42.4 C 27.6 34.5, 36.4 26.0, 51.6 14.2 C 39.8 27.0, 31.2 35.4, 24.6 42.4 Z";

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 64 64" fill="none">
  <defs>
    <linearGradient id="tileBg" x1="8" y1="4" x2="56" y2="60" gradientUnits="userSpaceOnUse">
      <stop offset="0%" stop-color="#111115"/>
      <stop offset="50%" stop-color="#070709"/>
      <stop offset="100%" stop-color="#020203"/>
    </linearGradient>
    <linearGradient id="tileRim" x1="32" y1="0" x2="32" y2="64" gradientUnits="userSpaceOnUse">
      <stop offset="0%" stop-color="#FFFFFF" stop-opacity="0.22"/>
      <stop offset="45%" stop-color="#FFFFFF" stop-opacity="0.08"/>
      <stop offset="100%" stop-color="#DDD0B4" stop-opacity="0.14"/>
    </linearGradient>
    <linearGradient id="shieldSilver" x1="15" y1="10" x2="49" y2="54" gradientUnits="userSpaceOnUse">
      <stop offset="0%" stop-color="#E4E4EA"/>
      <stop offset="55%" stop-color="#A0A0AA"/>
      <stop offset="100%" stop-color="#6A6A74"/>
    </linearGradient>
    <linearGradient id="bladeSilver" x1="21" y1="21" x2="43" y2="43" gradientUnits="userSpaceOnUse">
      <stop offset="0%" stop-color="#F0F0F5"/>
      <stop offset="100%" stop-color="#C8C8D2"/>
    </linearGradient>
    <linearGradient id="champagneArc" x1="20" y1="43" x2="52" y2="14" gradientUnits="userSpaceOnUse">
      <stop offset="0%" stop-color="#C9B896"/>
      <stop offset="58%" stop-color="#DDD0B4"/>
      <stop offset="100%" stop-color="#F4ECDA"/>
    </linearGradient>
    <mask id="sweepCutout">
      <rect width="64" height="64" fill="#FFFFFF"/>
      <path d="${goldSweep}" fill="#000000" stroke="#000000" stroke-width="${gapStroke}" stroke-linejoin="round"/>
    </mask>
  </defs>

  <!-- Machined obsidian tile -->
  <rect x="1.5" y="1.5" width="61" height="61" rx="${rx}" fill="url(#tileBg)" stroke="url(#tileRim)" stroke-width="${rimStroke}"/>

  <!-- Architectural open-aperture shield contour -->
  <path
    d="${shieldPath}"
    stroke="url(#shieldSilver)"
    stroke-width="${shieldStroke}"
    stroke-linecap="butt"
    stroke-linejoin="miter"
    fill="none"
  />

  <!-- Collinear cool-silver blade with precision negative-space crossing gap -->
  <path d="${silverBlade}" fill="url(#bladeSilver)" mask="url(#sweepCutout)"/>

  <!-- Pale champagne-gold orbital sweep piercing the upper-right aperture -->
  <path d="${goldSweep}" fill="url(#champagneArc)"/>
</svg>`;
}

async function renderIconsWithChromium(sizes) {
  const bin = findChromiumBinary();
  const port = 9250 + Math.floor(Math.random() * 400);
  const tmpProfile = fs.mkdtempSync(path.join(os.tmpdir(), "attenshield-icons-"));
  const proc = spawn(
    bin,
    [
      "--headless=new",
      "--disable-gpu",
      "--no-sandbox",
      "--disable-extensions",
      `--user-data-dir=${tmpProfile}`,
      `--remote-debugging-port=${port}`,
      "--window-size=256,256",
      "about:blank",
    ],
    { stdio: "ignore" }
  );

  try {
    let wsUrl = null;
    for (let i = 0; i < 60; i++) {
      try {
        const res = await fetch(`http://127.0.0.1:${port}/json/list`);
        const list = await res.json();
        const page = list.find((t) => t.type === "page" && t.webSocketDebuggerUrl);
        if (page) {
          wsUrl = page.webSocketDebuggerUrl;
          break;
        }
      } catch (_) {}
      await new Promise((r) => setTimeout(r, 120));
    }
    if (!wsUrl) throw new Error("Failed to connect to headless Chromium CDP.");

    const ws = new WebSocket(wsUrl);
    await new Promise((resolve, reject) => {
      ws.addEventListener("open", resolve, { once: true });
      ws.addEventListener("error", reject, { once: true });
    });

    let nextId = 1;
    const pending = new Map();
    ws.addEventListener("message", (evt) => {
      const msg = JSON.parse(String(evt.data));
      if (msg.id && pending.has(msg.id)) {
        const { resolve, reject } = pending.get(msg.id);
        pending.delete(msg.id);
        if (msg.error) reject(new Error(msg.error.message));
        else resolve(msg.result);
      }
    });

    const send = (method, params = {}) =>
      new Promise((resolve, reject) => {
        const id = nextId++;
        pending.set(id, { resolve, reject });
        ws.send(JSON.stringify({ id, method, params }));
      });

    await send("Page.enable");
    await send("Emulation.setDefaultBackgroundColorOverride", {
      color: { r: 0, g: 0, b: 0, a: 0 },
    });

    fs.mkdirSync(ICONS_DIR, { recursive: true });

    for (const size of sizes) {
      const svg = buildIconSvg(size);
      const html = `<!DOCTYPE html><html><head><style>*{margin:0;padding:0}html,body{width:${size}px;height:${size}px;overflow:hidden;background:transparent}svg{display:block;width:${size}px;height:${size}px}</style></head><body>${svg}</body></html>`;
      await send("Emulation.setDeviceMetricsOverride", {
        width: size,
        height: size,
        deviceScaleFactor: 1,
        mobile: false,
      });
      await send("Page.setDocumentContent", {
        frameId: (await send("Page.getFrameTree")).frameTree.frame.id,
        html,
      });
      await new Promise((r) => setTimeout(r, 80));
      const { data } = await send("Page.captureScreenshot", {
        format: "png",
        clip: { x: 0, y: 0, width: size, height: size, scale: 1 },
      });
      const png = Buffer.from(data, "base64");
      const outPath = path.join(ICONS_DIR, `icon${size}.png`);
      fs.writeFileSync(outPath, png);
      console.log(
        `Generated ${path.relative(process.cwd(), outPath)} (${size}x${size}, ${png.length} bytes)`
      );
    }

    ws.close();
  } finally {
    if (proc.exitCode === null) {
      proc.kill("SIGTERM");
      await new Promise((r) => setTimeout(r, 250));
      try {
        proc.kill("SIGKILL");
      } catch (_) {}
    }
    try {
      fs.rmSync(tmpProfile, { recursive: true, force: true });
    } catch (_) {}
  }
}

await renderIconsWithChromium([16, 32, 48, 128]);
