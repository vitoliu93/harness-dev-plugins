import { closeSync, existsSync, openSync, readFileSync, readSync, readdirSync, statSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import type { Adapter } from "../events.ts";
import { ClaudeAdapter } from "./claude.ts";
import { CodexAdapter } from "./codex.ts";

/** One more log that feeds the same session, such as a subagent transcript. */
export interface SideLog {
  file: string;
  create(): Adapter;
}

export interface SessionSource {
  source: string;
  file: string;
  create(): Adapter;
  /** Called on every poll; returns every side log known so far. */
  sideLogs?(): SideLog[];
}

function walk(dir: string, depth: number, visit: (file: string) => boolean): boolean {
  let entries;
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return false;
  }
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (depth > 0 && walk(full, depth - 1, visit)) return true;
    } else if (visit(full)) return true;
  }
  return false;
}

function claudeSideLogs(file: string): SideLog[] {
  const dir = path.join(file.replace(/\.jsonl$/, ""), "subagents");
  let names: string[];
  try {
    names = readdirSync(dir);
  } catch {
    return [];
  }
  const logs: SideLog[] = [];
  for (const name of names) {
    if (!name.endsWith(".jsonl")) continue;
    const metaFile = path.join(dir, name.replace(/\.jsonl$/, ".meta.json"));
    if (!existsSync(metaFile)) continue;
    let parentCallId: unknown;
    try {
      parentCallId = JSON.parse(readFileSync(metaFile, "utf8")).toolUseId;
    } catch {
      continue;
    }
    if (typeof parentCallId !== "string") continue;
    const id = parentCallId;
    logs.push({ file: path.join(dir, name), create: () => new ClaudeAdapter({ parentCallId: id }) });
  }
  return logs;
}

function findClaude(id: string): SessionSource | null {
  const root = path.join(process.env.CLAUDE_CONFIG_DIR ?? path.join(os.homedir(), ".claude"), "projects");
  let found: string | null = null;
  walk(root, 1, (file) => {
    const name = path.basename(file);
    if (!name.endsWith(".jsonl") || !name.startsWith(id)) return false;
    found = file;
    return true;
  });
  if (found === null) return null;
  const file: string = found;
  return { source: "claude-code", file, create: () => new ClaudeAdapter(), sideLogs: () => claudeSideLogs(file) };
}

function findCodex(id: string): SessionSource | null {
  const root = path.join(process.env.CODEX_HOME ?? path.join(os.homedir(), ".codex"), "sessions");
  let found: string | null = null;
  walk(root, 4, (file) => {
    const match = /^rollout-.+?-([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.jsonl$/i.exec(path.basename(file));
    if (match === null || !match[1].toLowerCase().startsWith(id.toLowerCase())) return false;
    found = file;
    return true;
  });
  if (found === null) return null;
  return { source: "codex", file: found, create: () => new CodexAdapter() };
}

const finders: ((id: string) => SessionSource | null)[] = [findClaude, findCodex];

function newest(files: string[]): string | null {
  let best: string | null = null;
  let bestTime = -1;
  for (const file of files) {
    const time = statSync(file).mtimeMs;
    if (time > bestTime) {
      best = file;
      bestTime = time;
    }
  }
  return best;
}

function head(file: string, bytes: number): string {
  const fd = openSync(file, "r");
  try {
    const buffer = Buffer.allocUnsafe(bytes);
    return buffer.subarray(0, readSync(fd, buffer, 0, bytes, 0)).toString("utf8");
  } finally {
    closeSync(fd);
  }
}

function latestClaude(cwd: string): string | null {
  const root = path.join(process.env.CLAUDE_CONFIG_DIR ?? path.join(os.homedir(), ".claude"), "projects");
  const files: string[] = [];
  walk(path.join(root, cwd.replace(/[^a-zA-Z0-9]/g, "-")), 0, (file) => {
    if (file.endsWith(".jsonl")) files.push(file);
    return false;
  });
  return newest(files);
}

function latestCodex(cwd: string): string | null {
  const root = path.join(process.env.CODEX_HOME ?? path.join(os.homedir(), ".codex"), "sessions");
  const files: string[] = [];
  walk(root, 4, (file) => {
    if (/^rollout-.*\.jsonl$/.test(path.basename(file))) files.push(file);
    return false;
  });
  files.sort((left, right) => statSync(right).mtimeMs - statSync(left).mtimeMs);
  const needle = JSON.stringify(cwd);
  return files.slice(0, 40).find((file) => head(file, 4096).includes(`"cwd":${needle}`)) ?? null;
}

/** The id of the session last written to in a working directory, or null. */
export function latest(cwd: string): string | null {
  const file = newest([latestClaude(cwd), latestCodex(cwd)].filter((found): found is string => found !== null));
  if (file === null) return null;
  const name = path.basename(file, ".jsonl");
  return /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.exec(name)?.[0] ?? name;
}

/** Finds the log of a session by its id, or by a prefix of at least 8 characters. */
export function locate(id: string): SessionSource | null {
  if (!/^[0-9a-zA-Z-]{8,}$/.test(id)) return null;
  for (const find of finders) {
    const source = find(id);
    if (source !== null) return source;
  }
  return null;
}

export { walk };
