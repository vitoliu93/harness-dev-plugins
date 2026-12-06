#!/usr/bin/env bun
// Resolves an agents.json alias to one route and the native flags its CLI needs.
// CLI: bun route.ts <alias> [--effort <level>] → one JSON line {route_id, alias, kind, cli, model, args}.

import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

const OBS = process.env.CCOBS_DIR ?? join(homedir(), ".claude/observability");
export const AGENTS_FILE = process.env.AGENTS_CONFIG ?? join(OBS, "agents/agents.json");
export const QUOTA_FILE = join(OBS, "agents/quota.json");
const REPROBE_MS = 20 * 3_600_000; // a quota wall with no stated reset gets one probe a night

export type Route = { id: string; alias: string; kind: string; cli?: string; model: string; effort?: string; args?: string[] };

/** Reset passed, or no reset stated and it has been a while: worth one probe. */
export function quotaBlocked(e: { limited_at?: string; reset_at?: string | null } | undefined, now = Date.now()): boolean {
  if (!e) return false;
  if (e.reset_at) return Date.parse(e.reset_at) > now;
  return now - Date.parse(e.limited_at ?? "") < REPROBE_MS;
}

/** The alias's routes in read order: normal first, quota-blocked and skipped ones dropped. */
export function aliasRoutes(alias: string, agents: any, quota: any, skip = new Set<string>(), effort?: string, now = Date.now()): Route[] {
  const a = agents.agents?.[alias];
  if (!a) return [];
  const ordered = [...a.routes.filter((r: any) => r.use === "normal"), ...a.routes.filter((r: any) => r.use !== "normal")];
  return ordered
    .filter((r: any) => !skip.has(r.id) && !quotaBlocked(quota.routes?.[r.id], now))
    .map((r: any) => ({ id: r.id, alias, kind: r.kind, cli: r.cli, model: r.model, effort: effort ?? (a.effort || undefined), args: r.args }));
}

/** Flags after `herdr agent start ... --`. Effort per carrier follows references/agent-config.md. */
export function nativeArgs(r: Route): string[] {
  const e = r.effort;
  const base = r.args ?? [];
  switch (r.kind) {
    case "claude": return [...base, "--model", r.model, "--permission-mode", "auto", ...(e ? ["--effort", e] : [])];
    case "codex": return [...base, "-m", r.model, ...(e ? ["-c", `model_reasoning_effort=${e}`] : [])];
    case "pi": return [...base, "--model", r.model, ...(e ? ["--thinking", e] : [])];
    default: return [...base, "--model", r.model]; // agy, cursor: effort is part of the model ID
  }
}

const onPath = (bin: string) => Bun.spawnSync(["sh", "-c", 'command -v "$1"', "sh", bin], { stdout: "ignore", stderr: "ignore" }).exitCode === 0;

if (import.meta.main) {
  const argv = process.argv.slice(2);
  const i = argv.indexOf("--effort");
  const effort = i >= 0 ? argv.splice(i, 2)[1] : undefined;
  const alias = argv[0]?.replace(/^@/, "");
  const die = (m: string) => { console.error(m); process.exit(1); };
  if (!alias) die("usage: route.ts <alias> [--effort <level>]");
  if (!existsSync(AGENTS_FILE)) die(`agents config not found: ${AGENTS_FILE}`);
  const agents = JSON.parse(readFileSync(AGENTS_FILE, "utf8"));
  if (!agents.agents?.[alias!]) die(`unknown alias '${alias}'. Known: ${Object.keys(agents.agents ?? {}).join(", ")}`);
  const quota = existsSync(QUOTA_FILE) ? JSON.parse(readFileSync(QUOTA_FILE, "utf8")) : { routes: {} };
  const all = aliasRoutes(alias!, agents, quota, new Set(), effort);
  const r = all.find((x) => onPath(x.cli ?? x.kind));
  if (!r) die(all.length ? `alias '${alias}': no route has its CLI on PATH (${all.map((x) => x.cli ?? x.kind).join(", ")})` : `alias '${alias}': every route is quota-blocked, see ${QUOTA_FILE}`);
  console.log(JSON.stringify({ route_id: r!.id, alias, kind: r!.kind, cli: r!.cli ?? r!.kind, model: r!.model, args: nativeArgs(r!) }));
}
