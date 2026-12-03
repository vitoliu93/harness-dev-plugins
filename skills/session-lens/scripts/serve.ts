#!/usr/bin/env bun
// session-lens: opens a live page for one agent session.
//   bun serve.ts [session-id] [--no-open]   start the local server if needed, print the URL, open it
//                                           without an id: the session last written to in this directory
//   bun serve.ts --daemon                   the server itself
import { existsSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import type { SeqEvent } from "./events.ts";
import { latest, locate } from "./adapters/index.ts";
import { Session, type Listener } from "./tail.ts";

const DIST = path.resolve(import.meta.dir, "../dist");
const APP = path.resolve(import.meta.dir, "../../../apps/session-lens");
const SOURCE_STAMP = path.join(DIST, ".source");
const POLL_MS = 700;
const BATCH = 400;
const IDLE_EXIT_MS = 30 * 60_000;

/** Changes whenever the scripts or the page change, so an old server is replaced. */
function buildStamp(): string {
  let latest = 0;
  for (const dir of [import.meta.dir, path.join(import.meta.dir, "adapters"), DIST]) {
    let names: string[];
    try {
      names = readdirSync(dir);
    } catch {
      continue;
    }
    for (const name of names) {
      const stat = statSync(path.join(dir, name));
      if (stat.isFile()) latest = Math.max(latest, stat.mtimeMs);
    }
  }
  return `${DIST}@${Math.round(latest)}`;
}

/** One server for each installed copy: copies of the skill do not replace each other. */
const STATE = process.env.SESSION_LENS_STATE
  ?? path.join(os.tmpdir(), `session-lens-${Bun.hash(DIST).toString(36)}.json`);

function contentType(file: string): string {
  if (file.endsWith(".js")) return "text/javascript; charset=utf-8";
  if (file.endsWith(".css")) return "text/css; charset=utf-8";
  if (file.endsWith(".html")) return "text/html; charset=utf-8";
  if (file.endsWith(".woff2")) return "font/woff2";
  if (file.endsWith(".woff")) return "font/woff";
  if (file.endsWith(".ttf")) return "font/ttf";
  if (file.endsWith(".svg")) return "image/svg+xml";
  return "application/octet-stream";
}

function daemon(): void {
  const stamp = buildStamp();
  const sessions = new Map<string, Session>();
  let lastUse = Date.now();
  const sessionOf = (id: string): Session | null => {
    let session = sessions.get(id);
    if (session !== undefined) return session;
    const source = locate(id);
    if (source === null) return null;
    session = new Session(source);
    sessions.set(id, session);
    return session;
  };

  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    idleTimeout: 0,
    fetch(request) {
      const url = new URL(request.url);
      // The page is for this machine only: refuse a request that reached us under another host name.
      if (!/^(127\.0\.0\.1|localhost):\d+$/.test(request.headers.get("host") ?? "")) {
        return new Response("Forbidden", { status: 403 });
      }
      lastUse = Date.now();
      if (url.pathname === "/api/health") return Response.json({ ok: true, pid: process.pid, stamp });
      const match = /^\/api\/sessions\/([^/]+)\/events$/.exec(url.pathname);
      if (match !== null) return stream(request, sessionOf(decodeURIComponent(match[1]!)));
      const relative = url.pathname.startsWith("/s/") ? "index.html" : url.pathname.slice(1);
      const file = path.resolve(DIST, relative);
      if (!file.startsWith(DIST + path.sep)) return new Response("Not found", { status: 404 });
      const body = Bun.file(file);
      return body.exists().then((exists) => exists
        ? new Response(body, { headers: { "content-type": contentType(file), "cache-control": "no-store" } })
        : new Response("Not found", { status: 404 }));
    },
  });

  function stream(request: Request, session: Session | null): Response {
    const encoder = new TextEncoder();
    let listener: Listener | null = null;
    let beat: ReturnType<typeof setInterval> | null = null;
    const close = () => {
      if (listener !== null) session?.listeners.delete(listener);
      if (beat !== null) clearInterval(beat);
    };
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        const send = (text: string) => {
          try {
            controller.enqueue(encoder.encode(text));
          } catch {
            close();
          }
        };
        if (session === null) {
          send("event: missing\ndata: {}\n\n");
          controller.close();
          return;
        }
        const sendEvents = (events: readonly SeqEvent[]) => {
          for (let at = 0; at < events.length; at += BATCH) {
            const batch = events.slice(at, at + BATCH);
            send(`id: ${batch.at(-1)!.seq}\ndata: ${JSON.stringify(batch)}\n\n`);
          }
        };
        const after = Number(request.headers.get("last-event-id") ?? -1);
        sendEvents(session.events.slice(Number.isFinite(after) ? after + 1 : 0));
        listener = sendEvents;
        session.listeners.add(listener);
        beat = setInterval(() => send(": keep-alive\n\n"), 20_000);
      },
      cancel: close,
    });
    request.signal.addEventListener("abort", close);
    return new Response(body, {
      headers: { "content-type": "text/event-stream", "cache-control": "no-store", connection: "keep-alive" },
    });
  }

  writeFileSync(STATE, JSON.stringify({ port: server.port, pid: process.pid }));
  setInterval(() => {
    let watched = 0;
    for (const session of sessions.values()) {
      watched += session.listeners.size;
      if (session.listeners.size > 0) session.poll();
    }
    if (watched > 0) lastUse = Date.now();
    else if (Date.now() - lastUse > IDLE_EXIT_MS) process.exit(0);
  }, POLL_MS);
}

/** A hash of everything the page is built from. */
function sourceHash(): string {
  const files: string[] = [];
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else files.push(full);
    }
  };
  for (const dir of ["src", "vendor"]) walk(path.join(APP, dir));
  for (const name of ["build.ts", "bun.lock", "package.json", "tsconfig.json"]) files.push(path.join(APP, name));
  let hash = 0n;
  for (const file of files.sort()) hash = BigInt(Bun.hash(readFileSync(file), hash));
  return hash.toString(36);
}

/** The built page is not in the repository: build it here on first use and after every source change. */
function ensureBuilt(): void {
  const manual = `cd "${APP}" && bun install --frozen-lockfile && bun build.ts`;
  if (!existsSync(path.join(APP, "build.ts"))) {
    if (existsSync(path.join(DIST, "index.html"))) return;
    console.error(`the page source is missing: ${APP}`);
    process.exit(1);
  }
  const want = sourceHash();
  try {
    if (readFileSync(SOURCE_STAMP, "utf8") === want) return;
  } catch {}
  console.error("building the page (first run or after an update)...");
  let failure = "";
  for (const step of [["bun", "install", "--frozen-lockfile"], ["bun", "build.ts"]]) {
    const run = Bun.spawnSync(step, { cwd: APP, stdout: "pipe", stderr: "pipe" });
    if (run.exitCode === 0) continue;
    failure = `${run.stdout.toString()}${run.stderr.toString()}`.trim();
    break;
  }
  if (failure === "") {
    writeFileSync(SOURCE_STAMP, want);
    return;
  }
  console.error(failure);
  console.error(`the page did not build. Run this in a terminal with network access, then run the command again:\n  ${manual}`);
  process.exit(1);
}

async function healthyPort(): Promise<number | null> {
  try {
    const state = JSON.parse(readFileSync(STATE, "utf8"));
    const response = await fetch(`http://127.0.0.1:${state.port}/api/health`, { signal: AbortSignal.timeout(800) });
    const health = (await response.json()) as { ok?: boolean; stamp?: string; pid?: number };
    if (health.ok === true && health.stamp === buildStamp()) return state.port;
    if (typeof health.pid === "number") process.kill(health.pid);
    return null;
  } catch {
    return null;
  }
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  if (args.includes("--daemon")) return daemon();
  const id = args.find((arg) => !arg.startsWith("--")) ?? latest(process.cwd());
  if (id === null) {
    console.error("no session found for this directory; usage: bun serve.ts <session-id> [--no-open]");
    process.exit(2);
  }
  const source = locate(id);
  if (source === null) {
    console.error(`session not found: ${id}`);
    process.exit(1);
  }
  const full = path.basename(source.file).replace(/\.jsonl$/, "").replace(/^rollout-.*?-(?=[0-9a-f]{8}-[0-9a-f]{4}-)/, "");
  ensureBuilt();
  let port = await healthyPort();
  if (port === null) {
    Bun.spawn(["bun", import.meta.path, "--daemon"], { stdio: ["ignore", "ignore", "ignore"], detached: true }).unref();
    for (let tries = 0; tries < 50 && port === null; tries += 1) {
      await Bun.sleep(100);
      port = await healthyPort();
    }
  }
  if (port === null) {
    console.error("the local server did not start");
    process.exit(1);
  }
  const url = `http://127.0.0.1:${port}/s/${full}`;
  console.log(url);
  if (!args.includes("--no-open")) {
    const opener = process.platform === "darwin" ? "open" : process.platform === "win32" ? "start" : "xdg-open";
    Bun.spawn([opener, url], { stdio: ["ignore", "ignore", "ignore"] }).unref();
  }
}

await main();
