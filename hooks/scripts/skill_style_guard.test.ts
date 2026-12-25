// skill-style-guard.sh, driven against a temporary git repo.
import { afterEach, beforeEach, expect, test } from "bun:test";
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

const HOOK = join(import.meta.dir, "skill-style-guard.sh");
const LINT = join(import.meta.dir, "..", "..", "scripts", "skill-style.ts");
const TIMEOUT = 20_000;
const GOOD = "---\nname: demo\ndescription: >-\n  Run a demo.\n  Use when a demo is needed.\n---\n";
const BAD = "---\nname: demo\ndescription: This skill runs a demo.\n---\n";

let root: string;
let skill: string;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "style-guard-"));
  if (Bun.spawnSync(["git", "init", "-q", root]).exitCode !== 0) throw new Error("git init failed");
  mkdirSync(join(root, ".claude-plugin"));
  writeFileSync(join(root, ".claude-plugin", "plugin.json"), '{"name":"dev-kit"}\n');
  mkdirSync(join(root, "scripts"));
  copyFileSync(LINT, join(root, "scripts", "skill-style.ts"));
  skill = join(root, "skills", "demo", "SKILL.md");
  mkdirSync(dirname(skill), { recursive: true });
  writeFileSync(skill, GOOD);
});

afterEach(() => rmSync(root, { recursive: true, force: true }));

async function runGuard(command = "git commit -m test", cwd = root): Promise<string> {
  const proc = Bun.spawn(["bash", HOOK], {
    stdin: new Blob([JSON.stringify({ cwd, tool_input: { command } })]),
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, code] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text(), proc.exited]);
  expect(code, `hook exited ${code}: ${stderr}`).toBe(0);
  return stdout;
}
const denied = (output: string) => JSON.parse(output).hookSpecificOutput.permissionDecision === "deny";

test("allows clean skills", async () => {
  expect(await runGuard()).toBe("");
}, TIMEOUT);

test("denies a style finding and names it", async () => {
  writeFileSync(skill, BAD);
  const output = await runGuard();
  expect(denied(output)).toBe(true);
  expect(output).toContain("description-block");
  expect(output).toContain("skill-style.ts");
}, TIMEOUT);

test("denies an orphan skill directory", async () => {
  const orphan = join(root, "skills", "orphan", "scripts");
  mkdirSync(orphan, { recursive: true });
  writeFileSync(join(orphan, "run.sh"), "echo ok\n");
  const output = await runGuard();
  expect(denied(output)).toBe(true);
  expect(output).toContain("missing-skill");
}, TIMEOUT);

test("follows cd and git -C to another repo", async () => {
  writeFileSync(skill, BAD);
  const other = mkdtempSync(join(tmpdir(), "style-guard-other-"));
  Bun.spawnSync(["git", "init", "-q", other]);
  try {
    expect(await runGuard(`cd '${other}' && git commit -m x`)).toBe("");
    expect(await runGuard(`git -C "${other}" commit -m x`)).toBe("");
    expect(denied(await runGuard(`cd ${root} && git commit -m x`, other))).toBe(true);
  } finally {
    rmSync(other, { recursive: true, force: true });
  }
}, TIMEOUT);

test("ignores commits that do not touch skills", async () => {
  rmSync(join(root, "skills"), { recursive: true });
  writeFileSync(join(root, "README.md"), "docs\n");
  expect(await runGuard()).toBe("");
}, TIMEOUT);

test("ignores other commands and other plugins", async () => {
  writeFileSync(skill, BAD);
  expect(await runGuard("git status")).toBe("");
  writeFileSync(join(root, ".claude-plugin", "plugin.json"), '{"name":"team-kit"}\n');
  expect(await runGuard()).toBe("");
}, TIMEOUT);

test("allows when the linter is missing", async () => {
  writeFileSync(skill, BAD);
  rmSync(join(root, "scripts"), { recursive: true });
  expect(await runGuard()).toBe("");
}, TIMEOUT);
