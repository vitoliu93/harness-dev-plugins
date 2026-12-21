#!/usr/bin/env bun
// bun screenshot.ts <page.html> [--width 1440] [--out-dir <dir>]
// Renders the page in headless Chrome, writes one PNG per 1600 px of page height,
// prints their paths, then prints page errors (script errors, console errors, failed loads).
// Exit 2 when the page has errors.
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

const TILE = 1600;
const MAX_TILES = 8;
const SETTLE_MS = 1500;
const TIMEOUT_MS = 45_000;

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(name);
  return i > 0 ? process.argv[i + 1] : undefined;
}

function chromePath(): string {
  const candidates = [
    process.env.CHROME_PATH,
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    "/Applications/Chromium.app/Contents/MacOS/Chromium",
    "/usr/bin/google-chrome",
    "/usr/bin/chromium",
    "/usr/bin/chromium-browser",
  ];
  const found = candidates.find((p) => p && existsSync(p));
  if (!found) {
    console.error("Chrome not found. Install Google Chrome or set CHROME_PATH.");
    process.exit(1);
  }
  return found;
}

const page = process.argv[2];
if (!page || page.startsWith("--")) {
  console.error("usage: bun screenshot.ts <page.html> [--width 1440] [--out-dir <dir>]");
  process.exit(1);
}
const file = path.resolve(page);
if (!existsSync(file)) {
  console.error(`not found: ${file}`);
  process.exit(1);
}
const width = Number(arg("--width") ?? 1440);
const base = path.basename(file, path.extname(file));
const outDir = path.resolve(arg("--out-dir") ?? path.join(os.tmpdir(), "use-html-shots", `${base}-${Date.now()}`));
mkdirSync(outDir, { recursive: true });

const profile = mkdtempSync(path.join(os.tmpdir(), "use-html-chrome-"));
const chrome = Bun.spawn(
  [
    chromePath(),
    "--headless=new",
    "--disable-gpu",
    "--no-first-run",
    "--no-default-browser-check",
    "--hide-scrollbars",
    "--remote-debugging-port=0",
    `--user-data-dir=${profile}`,
    "about:blank",
  ],
  { stdout: "ignore", stderr: "ignore" },
);

function cleanup() {
  chrome.kill();
  try {
    rmSync(profile, { recursive: true, force: true });
  } catch {}
}

const timer = setTimeout(() => {
  console.error(`timed out after ${TIMEOUT_MS / 1000}s`);
  cleanup();
  process.exit(1);
}, TIMEOUT_MS);

async function devtoolsPort(): Promise<number> {
  const portFile = path.join(profile, "DevToolsActivePort");
  for (let i = 0; i < 200; i++) {
    if (existsSync(portFile)) {
      const port = Number(readFileSync(portFile, "utf8").split("\n")[0]);
      if (port) return port;
    }
    await Bun.sleep(50);
  }
  throw new Error("Chrome did not open a DevTools port");
}

const port = await devtoolsPort();
const targets = (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()) as Array<{
  type: string;
  webSocketDebuggerUrl: string;
}>;
const target = targets.find((t) => t.type === "page");
if (!target) throw new Error("no page target");

const ws = new WebSocket(target.webSocketDebuggerUrl);
await new Promise((resolve, reject) => {
  ws.onopen = resolve;
  ws.onerror = reject;
});

let nextId = 1;
const pending = new Map<number, (msg: any) => void>();
const listeners = new Map<string, (params: any) => void>();
ws.onmessage = (event) => {
  const msg = JSON.parse(String(event.data));
  if (msg.id && pending.has(msg.id)) {
    pending.get(msg.id)!(msg);
    pending.delete(msg.id);
  } else if (msg.method) {
    listeners.get(msg.method)?.(msg.params);
  }
};

function send(method: string, params: object = {}): Promise<any> {
  const id = nextId++;
  ws.send(JSON.stringify({ id, method, params }));
  return new Promise((resolve, reject) =>
    pending.set(id, (msg) => (msg.error ? reject(new Error(`${method}: ${msg.error.message}`)) : resolve(msg.result))),
  );
}

const errors: string[] = [];
listeners.set("Runtime.exceptionThrown", (p) =>
  errors.push(`script: ${p.exceptionDetails.exception?.description ?? p.exceptionDetails.text}`),
);
listeners.set("Runtime.consoleAPICalled", (p) => {
  if (p.type !== "error") return;
  errors.push(`console: ${p.args.map((a: any) => a.value ?? a.description ?? "").join(" ")}`);
});
listeners.set("Log.entryAdded", (p) => {
  if (p.entry.level === "error") errors.push(`load: ${p.entry.text}${p.entry.url ? ` ${p.entry.url}` : ""}`);
});

let loaded!: () => void;
const loadFired = new Promise<void>((resolve) => (loaded = resolve));
listeners.set("Page.loadEventFired", () => loaded());

await send("Runtime.enable");
await send("Log.enable");
await send("Page.enable");
await send("Emulation.setDeviceMetricsOverride", { width, height: 900, deviceScaleFactor: 1, mobile: false });
await send("Page.navigate", { url: Bun.pathToFileURL(file).href });
await loadFired;
await Bun.sleep(SETTLE_MS);

const { result } = await send("Runtime.evaluate", {
  expression: "Math.max(document.documentElement.scrollHeight, document.body?.scrollHeight ?? 0)",
  returnByValue: true,
});
const height = Math.max(1, Number(result.value));
const shots: string[] = [];
for (let y = 0, n = 1; y < height && n <= MAX_TILES; y += TILE, n++) {
  const { data } = await send("Page.captureScreenshot", {
    format: "png",
    captureBeyondViewport: true,
    clip: { x: 0, y, width, height: Math.min(TILE, height - y), scale: 1 },
  });
  const out = path.join(outDir, `${base}-${n}.png`);
  writeFileSync(out, Buffer.from(data, "base64"));
  shots.push(out);
}

clearTimeout(timer);
ws.close();
cleanup();

for (const shot of shots) console.log(shot);
if (height > TILE * MAX_TILES) console.log(`page is ${height}px high; only the first ${TILE * MAX_TILES}px were captured`);
if (errors.length) {
  console.log("errors:");
  for (const e of errors) console.log(`  ${e}`);
  process.exit(2);
}
