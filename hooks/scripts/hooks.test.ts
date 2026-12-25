/**
 * Self-check for the hooks. Run: bun test
 *
 * Each case pipes a fixture payload into the hook and asserts on stdout.
 * No framework beyond bun:test, no fixtures dir — the smallest thing that
 * fails if the logic breaks. (Port of test_hooks.py.)
 */

import { expect, test } from "bun:test";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const TIMEOUT = 20_000;

interface RunResult {
  stdout: string;
  stderr: string;
  code: number;
}

async function spawnHook(
  argv: string[],
  input: string,
  env: Record<string, string> = {},
): Promise<RunResult> {
  const proc = Bun.spawn(argv, {
    stdin: new Blob([input]),
    stdout: "pipe",
    stderr: "pipe",
    env: { ...process.env, ...env },
  });
  const [stdout, stderr, code] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
    proc.exited,
  ]);
  return { stdout, stderr, code };
}

async function run(
  script: string,
  payload: unknown,
  env: Record<string, string> = {},
): Promise<string> {
  const r = await spawnHook(["bun", join(HERE, script)], JSON.stringify(payload), env);
  expect(r.code, `${script} exited ${r.code}: ${r.stderr}`).toBe(0);
  return r.stdout;
}

async function runBun(
  script: string,
  payload: unknown,
  env: Record<string, string> = {},
): Promise<string> {
  const r = await spawnHook(["bun", "run", join(HERE, script)], JSON.stringify(payload), env);
  expect(r.code, `${script} exited ${r.code}: ${r.stderr}\nstdout: ${r.stdout}`).toBe(0);
  return r.stdout;
}

function tmp(): string {
  return mkdtempSync(join(tmpdir(), "hooks-test-"));
}

test("session-replay: a dispatched agent gets no [LEARN] or todo convention", async () => {
  const d = mkdtempSync(join(tmpdir(), "replay-"));
  try {
    const env = { CCOBS_DIR: d, DEVKIT_DELEGATED: "" };
    const mine = await run("session-replay.ts", { cwd: d, source: "startup" }, env);
    expect(mine).toContain("<learn-convention>");
    const theirs = await run("session-replay.ts", { cwd: d, source: "startup" }, { ...env, DEVKIT_DELEGATED: "1" });
    expect(theirs).not.toContain("<learn-convention>");
    expect(theirs).not.toContain("<todo-convention>");
  } finally {
    rmSync(d, { recursive: true, force: true });
  }
}, TIMEOUT);

test("security-relay", async () => {
  const hit = {
    tool_name: "Agent",
    tool_response: [{ type: "text", text: "SECURITY WARNING: This subagent performed actions..." }],
  };
  const out = await run("security-warning-relay.ts", hit);
  expect(JSON.parse(out).hookSpecificOutput.hookEventName).toBe("PostToolUse");

  expect(await run("security-warning-relay.ts", { tool_name: "Agent", tool_response: "all good" }))
    .toBe(""); // fired without the needle
  expect(
    await run("security-warning-relay.ts", { tool_name: "Bash", tool_response: "SECURITY WARNING" }),
  ).toBe(""); // fired on a non-Agent tool
}, TIMEOUT);

test("learn-capture only captures a [LEARN] that starts its line", async () => {
  const d = tmp();
  try {
    const tp = join(d, "t.jsonl");
    const text =
      "说明一下：`[LEARN] x: 这是在讨论约定，不该被抓` 这个通道保持原样。\n" +
      "- [LEARN] project: 行首的才算\n" +
      "[LEARN] feedback: 顶格的也算";
    writeFileSync(tp, JSON.stringify({ type: "assistant", message: { content: [{ type: "text", text }] } }) + "\n");
    await run("learn-capture.ts", { transcript_path: tp, cwd: d, session_id: "abcdef12-0000" });
    const got = readFileSync(join(d, ".claude", "LEARNED.md"), "utf-8");
    expect(got).toContain("[project] 行首的才算");
    expect(got).toContain("[feedback] 顶格的也算");
    expect(got).not.toContain("讨论约定");
  } finally {
    rmSync(d, { recursive: true, force: true });
  }
}, TIMEOUT);

test("skill-path-fallback: deny bare placeholder, allow single-quoted and quoted-heredoc bodies", async () => {
  const run = (command: string) =>
    spawnHook(["bash", join(HERE, "skill-path-fallback.sh")], JSON.stringify({ tool_input: { command } }));
  const P = "${CLAUDE_PLUGIN_ROOT}";
  const denied = async (c: string) => (await run(c)).stdout.includes('"deny"');
  expect(await denied(`bun ${P}/x.ts`)).toBe(true);
  expect(await denied(`bun "${P}/x.ts"`)).toBe(true);
  expect(await denied(`cat <<EOF\n${P}\nEOF`)).toBe(true); // unquoted heredoc expands
  expect(await denied(`git commit -m '${P}'`)).toBe(false);
  expect(await denied(`python3 - <<'EOF'\nd = {"c": "\\"${P}\\""}\nEOF`)).toBe(false);
  expect(await denied(`cat <<"X" > f\n${P}\nX\necho ok`)).toBe(false);
  expect(await denied(`cat <<-\\X\n\t${P}\n\tX\nbun ${P}/y.ts`)).toBe(true); // body stripped, line after it still checked
}, TIMEOUT);

test("todo-sweep: hands back this session's parked items, 5 rounds a chain, 5 times an item, keep only after a hand-back", async () => {
  const d = tmp();
  try {
    const repo = join(d, "roots", "demo");
    mkdirSync(repo, { recursive: true });
    writeFileSync(join(repo, "a.ts"), "export const a = 1;\n");
    Bun.spawnSync(["sh", "-c", "git init -q && git add -A && git -c user.name=t -c user.email=t@t commit -qm init"], { cwd: repo });
    const env = { CCOBS_DIR: join(d, "obs"), TODO_REPO_ROOTS: join(d, "roots"), CLAUDE_CODE_SESSION_ID: "s1", DEVKIT_DELEGATED: "" };
    mkdirSync(env.CCOBS_DIR);
    const cli = (...a: string[]) => spawnHook(["bun", join(HERE, "../../skills/ccobs/scripts/todo.ts"), ...a], "", env);
    const add = async (title: string) => /added (t-\w+)/.exec((await cli("add", "--title", title, "--repo", "demo", "--evidence", "a.ts:1")).stdout)![1];
    const stop = (session_id: string, stop_hook_active = false, extra = {}) => run("todo-sweep.ts", { session_id, stop_hook_active }, { ...env, ...extra });

    expect(await stop("s1")).toBe("");
    const a = await add("a 的值不对");
    expect(await stop("other")).toBe("");
    expect(await stop("s1", false, { DEVKIT_DELEGATED: "1" })).toBe("");
    expect((await cli("keep", a, "--why", "要用户定")).code).toBe(1); // not handed back yet
    expect((await cli("dismiss", a)).code).toBe(1); // its own item leaves by a fix or keep
    expect((await cli("close", a)).code).toBe(1);
    const first = JSON.parse(await stop("s1"));
    expect(first.decision).toBe("block");
    expect(first.reason).toContain("round 1 of 5");
    expect(first.reason).toContain(a);
    expect((await cli("keep", a, "--why", "读了 a.ts，改值要用户定口径")).stdout).toContain("kept");
    expect(await stop("s1", true)).toBe("");

    const b = await add("b 一直修不掉");
    for (let i = 1; i <= 5; i++) expect(JSON.parse(await stop("s1", i > 1)).reason).toContain(`round ${i} of 5`);
    expect(await stop("s1", true)).toBe(""); // chain used up: released
    expect(await stop("s1")).toBe(""); // and never listed again
    expect((await cli("list")).stdout).toContain(b); // still in the ledger

    const c = await add("c 每次都是新的一串");
    for (let i = 0; i < 5; i++) expect(JSON.parse(await stop("s1")).reason).toContain(c);
    expect(await stop("s1")).toBe("");
  } finally {
    rmSync(d, { recursive: true, force: true });
  }
}, 60_000);
