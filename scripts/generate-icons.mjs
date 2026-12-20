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

// Solid backing keeps the mark independent of Chrome's toolbar and hover colors.
// Coordinates snap to the target pixel grid at every registered raster size.
export function buildIconSvg(size) {
  const px = value => Math.round(value * size / 16);
  const p = (x, y) => `${px(x)} ${px(y)}`;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}" shape-rendering="crispEdges">
  <rect width="${size}" height="${size}" fill="#111318"/>
  <path d="M ${p(8, 1)} L ${p(14, 3)} L ${p(14, 9)} L ${p(13, 12)} L ${p(8, 15)} L ${p(3, 12)} L ${p(2, 9)} L ${p(2, 3)} Z" fill="#f0f1f3"/>
  <path d="M ${p(8, 3)} L ${p(12, 4)} L ${p(12, 9)} L ${p(11, 11)} L ${p(8, 13)} L ${p(5, 11)} L ${p(4, 9)} L ${p(4, 4)} Z" fill="#111318"/>
  <path d="M ${p(5, 5)} L ${p(7, 5)} L ${p(11, 11)} L ${p(9, 11)} Z" fill="#f0f1f3"/>
  <path d="M ${p(11, 4)} L ${p(12, 5)} L ${p(6, 12)} L ${p(5, 11)} Z" fill="#e8c878"/>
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

await renderIconsWithChromium([16, 24, 32, 48, 128]);
