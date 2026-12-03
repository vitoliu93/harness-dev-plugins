import { readdirSync, existsSync, readFileSync } from "node:fs";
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
