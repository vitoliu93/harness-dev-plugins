#!/usr/bin/env bun
/**
 * SessionStart hook: replay the rolled-up rules for this project.
 *
 * Plain stdout + exit 0 == injected into context. Verified on both clients:
 * Codex ignores `hookSpecificOutput.additionalContext` here and only picks up
 * plain stdout, so never switch this to JSON.
 *
 * Zero model calls — the digest under ~/.claude/observability/rules/ is built
 * ahead of time by `ccobs/scripts/rollup.ts` on the launchd schedule.
 */

import { readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import * as path from "node:path";

import { MAX_PROJECT_RULES, topRules } from "../../skills/ccobs/scripts/rules-digest.ts";

const MAX_GLOBAL_RULES = 6;
const HEARTBEAT = path.join(homedir(), ".claude", "observability", "distill.heartbeat");
const HEARTBEAT_MAX_AGE_H = 48; // distill runs hourly; no beat for 48h means the pipeline is dead

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function isFile(p: string): boolean {
  try {
    return statSync(p).isFile();
  } catch {
    return false;
  }
}

function print(s: string): void {
  process.stdout.write(s + "\n");
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------

function run(): void {
  const payload = JSON.parse(readFileSync(0, "utf-8")) as Record<string, unknown>;
  if (payload === null || typeof payload !== "object" || Array.isArray(payload)) return;
  const cwd = String(payload.cwd || ".");
  if (payload.source === "compact") return; // the rules survive compaction; don't re-inject
  // Herdr sets these for every pane it launches; agents spawned via use-agents
  // must land in this same workspace, so hand the IDs to the model up front.
  const ws = process.env.HERDR_WORKSPACE_ID;
  if (ws) {
    print(
      `<herdr-context>workspace_id=${ws} tab_id=${process.env.HERDR_TAB_ID ?? ""} ` +
      `pane_id=${process.env.HERDR_PANE_ID ?? ""}. When use-agents spawns agents through ` +
      "Herdr, create their tabs with `--workspace <workspace_id>` so they stay in this workspace.</herdr-context>",
    );
  }
  try {
    // Lines already in the model's context: a digest rule that restates one of
    // them is a wasted slot, so hand them to the picker.
    const known: string[] = [];
    for (const f of [path.join(cwd, "AGENTS.md"), path.join(cwd, "CLAUDE.md"), path.join(homedir(), ".claude", "CLAUDE.md")]) {
      if (!isFile(f)) continue;
      for (const line of readFileSync(f, "utf-8").split(/\r\n?|\n/)) {
        const t = line.replace(/^\s*[-*]\s*/, "").trim();
        if (t.length >= 8 && !t.startsWith("#") && !t.startsWith("@")) known.push(t);
      }
    }
    const { project, global } = topRules(cwd, MAX_PROJECT_RULES, known);
    if (project.length || global.length) {
      print("<rolled-up-rules>");
      print(
        "Rules distilled from past sessions across every client (Claude Code, Codex, ...). " +
        "×N is how often it recurred, so it is confidence, not proof — a rule can still be stale. " +
        "If one turns out wrong today, /debrief edits the digest under ~/.claude/observability/rules/.",
      );
      for (const r of project) print(`- ${r.text} ×${r.count} (${r.last})`);
      for (const r of global.slice(0, MAX_GLOBAL_RULES)) print(`- [全局] ${r.text} ×${r.count} (${r.last})`);
      print("</rolled-up-rules>");
    }
  } catch {
    // digest missing or malformed: the rest of the replay still runs
  }
  if (isFile(HEARTBEAT)) {
    const ageH = (Date.now() - statSync(HEARTBEAT).mtimeMs) / 3_600_000;
    if (ageH > HEARTBEAT_MAX_AGE_H) {
      print(
        `<pipeline-alarm>ccobs distill heartbeat is ${ageH.toFixed(0)}h old ` +
        `(threshold ${HEARTBEAT_MAX_AGE_H}h) — the distillation pipeline is likely dead. ` +
        "Tell the user; check ~/.claude/observability/ingest.log and launchd job " +
        "com.vito.ccobs.ingest.</pipeline-alarm>",
      );
    }
  }
}

try {
  run();
} catch {
  // fail-open: any exception → silent exit 0
}
process.exit(0);
