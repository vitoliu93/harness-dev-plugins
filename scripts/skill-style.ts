#!/usr/bin/env bun
// Deterministic style checks for the skills in this repo. Contract: docs/skill-style.md.
//   bun scripts/skill-style.ts [--workspace-root skills] [--json] [--fail-on-issues]

import fs from "node:fs";
import path from "node:path";

const SKIP_PARTS = new Set([".git", "__pycache__", "_archive", "archive", "dist", "evals", "node_modules", "reports", "tests", "venv", ".venv"]);
const RUNTIME_DOC_DIRS = ["references", "assets", "templates", "scripts", "agents"];
const SURFACE_DIRS = new Set([...RUNTIME_DOC_DIRS, "evals"]);
const SCAN_SUFFIXES = new Set([".md", ".json", ".py", ".sh", ".ts", ".js", ".mjs", ".yaml", ".yml"]);
const ALLOW = /style-lint:\s*allow\s+([a-z0-9_,-]+)\s+--\s+\S+/i;

const WB = "(?![\\p{L}\\p{N}_])";
const WHEN_LINE = new RegExp(
  "^(?:Use when" + WB + "|Use before" + WB + "|Use after" + WB + "|Use for" + WB + "|Invoke when" + WB +
    "|When .+ use" + WB + "|当.+时使用[。.]?$|在.+时使用[。.]?$|需要.+时使用[。.]?$|适用于.+)",
  "iu",
);
const BAD_FIRST_LINE = new RegExp("^(?:This skill" + WB + "|本\\s*skill" + WB + "|这个\\s*skill" + WB + "|Use when" + WB + "|Invoke when" + WB + "|当.+时使用)", "u");

const TICKET: [string, RegExp, string] = [
  "internal-ticket",
  /(?<![A-Z0-9])(?:IJ|IK)[A-Z0-9]{4,}(?![A-Z0-9])/,
  "Use a fictional placeholder unless runtime requires this exact external id.",
];
const USER_PATH = "Replace the user-specific absolute path with a skill/plugin root or configurable variable.";
const LOCAL_PATHS: [RegExp, string][] = [
  [/\/Users\/[A-Za-z0-9._-]+(?=\/|\s|#|$)/, USER_PATH],
  [/\/home\/[A-Za-z0-9._-]+(?=\/|\s|#|$)/, USER_PATH],
  [new RegExp("~/(?:codebase|Documents|Downloads|Desktop|tmp)(?:/|" + WB + ")", "u"), "Use a named environment variable; a home-directory workspace is not portable."],
  [/<[A-Za-z0-9_-]+-base>\//, "Use a named repository-root variable or a remote repository reference."],
  [/\$\{?[A-Z][A-Z0-9_]*_SKILL_DIR\}?\/\.\.\//, "Do not assume a sibling skill path; resolve it from the plugin root or a named variable."],
  [/\$\{?CLAUDE_(?:SKILL_DIR|PLUGIN_ROOT)\}?/, "Use a host-neutral named skill directory populated from the loaded SKILL.md path."],
];
const FIXED_ID: [RegExp, string] = [
  new RegExp("(?:workspace[_ -]?id|WORKSPACE_ID).{0,100}(?<![\\p{L}\\p{N}_])[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}" + WB, "iu"),
  "Resolve workspace ids at runtime or accept them through a named environment variable.",
];

export interface StyleIssue { skill: string; skill_path: string; file: string; line: number; code: string; message: string; excerpt: string }

const readLines = (p: string): string[] => {
  const lines = fs.readFileSync(p, "utf8").split(/\r?\n/);
  if (lines.at(-1) === "") lines.pop();
  return lines;
};
const suffix = (name: string): string => {
  const i = name.lastIndexOf(".");
  return i > 0 && i < name.length - 1 ? name.slice(i) : "";
};
const skipped = (rel: string, skip = SKIP_PARTS): boolean => rel.split(path.sep).some((part) => skip.has(part));
const isFile = (p: string): boolean => { try { return fs.statSync(p).isFile(); } catch { return false; } };

function walk(root: string): string[] {
  const out: string[] = [];
  const visit = (dir: string) => {
    let entries: fs.Dirent[];
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) visit(p);
      else out.push(p);
    }
  };
  visit(root);
  return out.sort();
}

export function find_skill_dirs(root: string): string[] {
  return walk(root)
    .filter((p) => path.basename(p) === "SKILL.md" && !skipped(path.relative(root, p)))
    .map((p) => path.dirname(p));
}

function find_orphan_dirs(root: string): string[] {
  const skip = new Set([...SKIP_PARTS].filter((part) => part !== "evals"));
  const found = new Set<string>();
  for (const p of walk(root)) {
    if (!isFile(p) || path.basename(p) === "SKILL.md") continue;
    const parts = path.relative(root, p).split(path.sep);
    if (parts.some((part) => skip.has(part))) continue;
    const at = parts.slice(0, -1).findIndex((part) => SURFACE_DIRS.has(part));
    const owner = at >= 0 ? path.join(root, ...parts.slice(0, at)) : path.dirname(p);
    if (owner === root || fs.existsSync(path.join(owner, "SKILL.md"))) continue;
    if (SCAN_SUFFIXES.has(suffix(path.basename(p))) || parts.some((part) => SURFACE_DIRS.has(part))) found.add(owner);
  }
  return [...found].sort();
}

function description(p: string): [string[], number, string] {
  const lines = readLines(p);
  const end = lines[0]?.trim() === "---" ? lines.indexOf("---", 1) : -1;
  if (end < 0) return [[], 1, "missing"];
  for (let i = 1; i < end; i++) {
    if (!lines[i].startsWith("description:")) continue;
    const value = lines[i].slice("description:".length).trim();
    if (![">-", ">", "|-", "|"].includes(value)) return [value ? [value] : [], i + 1, "inline"];
    const content: string[] = [];
    for (let c = i + 1; c < end && (/^[ \t]/.test(lines[c]) || !lines[c].trim()); c++) {
      if (lines[c].trim()) content.push(lines[c].trim());
    }
    return [content, i + 1, value];
  }
  return [[], 1, "missing"];
}

function skillName(dir: string): string {
  const line = readLines(path.join(dir, "SKILL.md")).slice(0, 40).find((l) => l.startsWith("name:"));
  return line ? line.slice(5).trim().replace(/^["']+|["']+$/g, "") : path.basename(dir);
}

const allowed = (line: string): Set<string> =>
  new Set((ALLOW.exec(line)?.[1] ?? "").split(",").map((c) => c.trim()).filter(Boolean));

export function audit_skill(root: string, dir: string): StyleIssue[] {
  const skill = skillName(dir);
  const rel = (p: string) => path.relative(root, p) || p;
  const issues: StyleIssue[] = [];
  const add = (p: string, line: number, code: string, message: string, excerpt: string) =>
    issues.push({ skill, skill_path: rel(dir), file: rel(p), line, code, message, excerpt: [...excerpt.trim()].slice(0, 240).join("") });

  const main = path.join(dir, "SKILL.md");
  const [content, at, block] = description(main);
  if (block !== ">-") add(main, at, "description-block", "Use a folded 'description: >-' block.", "description style: " + block);
  if (content.length !== 2) {
    add(main, at, "description-two-lines", "Write exactly two content lines: what it does, then when to use it.", content.join(" | "));
  } else {
    if (BAD_FIRST_LINE.test(content[0])) add(main, at + 1, "description-action", "Start line 1 with the action; do not introduce or route the skill.", content[0]);
    if (!WHEN_LINE.test(content[1])) add(main, at + 2, "description-when", "Start line 2 with an invocation phrase such as 'Use when', 'Use before', or '当…时使用'.", content[1]);
  }

  const docs = [
    ...fs.readdirSync(dir).filter((n) => n.endsWith(".md")).sort().map((n) => path.join(dir, n)),
    ...RUNTIME_DOC_DIRS.flatMap((d) => walk(path.join(dir, d)).filter((p) => p.endsWith(".md") && !skipped(path.relative(dir, p)))),
  ];
  for (const p of new Set(docs)) {
    const isMain = path.basename(p) === "SKILL.md";
    const limit = isMain ? 240 : 360;
    let inCode = false;
    let inFrontmatter = false;
    readLines(p).forEach((line, i) => {
      const s = line.trim();
      if (isMain && i === 0 && s === "---") { inFrontmatter = true; return; }
      if (inFrontmatter) { if (s === "---") inFrontmatter = false; return; }
      if (s.startsWith("```")) { inCode = !inCode; return; }
      if (inCode) return;
      const ok = allowed(line);
      if (!ok.has(TICKET[0]) && TICKET[1].test(line)) add(p, i + 1, TICKET[0], TICKET[2], line);
      if ([...s].length > limit && !ok.has("prose-wall") && !/^(#|\||<!--|\[[^\]]+\]:)/.test(s)) {
        add(p, i + 1, "prose-wall", "Split this runtime prose line below " + limit + " characters.", line);
      }
    });
  }

  for (const p of walk(dir)) {
    const name = path.basename(p);
    const ext = suffix(name);
    if (!isFile(p) || !SCAN_SUFFIXES.has(ext) || skipped(path.relative(dir, p)) || name.startsWith("test_") || name.endsWith(".test.ts")) continue;
    readLines(p).forEach((line, i) => {
      const s = line.trim();
      const ok = allowed(line);
      const meta = [".json", ".yaml", ".yml"].includes(ext) || ([".py", ".sh"].includes(ext) ? s.startsWith("#") : [".js", ".mjs", ".ts"].includes(ext) && /^(\/\/|\/\*|\*)/.test(s));
      if (meta && !ok.has(TICKET[0]) && TICKET[1].test(line)) add(p, i + 1, TICKET[0], TICKET[2], line);
      if (!ok.has("local-path")) for (const [re, msg] of LOCAL_PATHS) if (re.test(line)) add(p, i + 1, "local-path", msg, line);
      if (!ok.has("fixed-runtime-id") && FIXED_ID[0].test(line)) add(p, i + 1, "fixed-runtime-id", FIXED_ID[1], line);
    });
  }
  return issues;
}

export function audit_workspace(workspaceRoot: string): StyleIssue[] {
  const root = fs.realpathSync(path.resolve(workspaceRoot));
  const issues = find_skill_dirs(root).flatMap((dir) => audit_skill(root, dir));
  for (const orphan of find_orphan_dirs(root)) {
    const rel = path.relative(root, orphan);
    issues.push({ skill: path.basename(orphan), skill_path: rel, file: rel, line: 1, code: "missing-skill", message: "Add SKILL.md before shipping references, scripts, assets, or templates.", excerpt: orphan });
  }
  const key = (x: StyleIssue) => [x.skill_path, x.file, String(x.line).padStart(8, "0"), x.code].join("\x00");
  return issues.sort((a, b) => (key(a) < key(b) ? -1 : key(a) > key(b) ? 1 : 0));
}

if (import.meta.main) {
  const argv = process.argv.slice(2);
  const at = argv.indexOf("--workspace-root");
  const root = fs.realpathSync(path.resolve(at >= 0 ? argv[at + 1] : "."));
  const issues = audit_workspace(root);
  const count = find_skill_dirs(root).length;
  if (argv.includes("--json")) {
    console.log(JSON.stringify({ ok: issues.length === 0, workspace_root: root, skill_count: count, issue_count: issues.length, issues }, null, 2));
  } else if (issues.length) {
    for (const x of issues) console.log(x.file + ":" + x.line + ": " + x.code + ": " + x.message);
    console.log(issues.length + " style issue(s)");
  } else {
    console.log("style clean: " + count + " skill(s)");
  }
  if (argv.includes("--fail-on-issues") && issues.length) process.exit(1);
}
