/**
 * Self-check for the hooks. Run: bun test
 *
 * Each case pipes a fixture payload into the hook and asserts on stdout.
 * No framework beyond bun:test, no fixtures dir — the smallest thing that
 * fails if the logic breaks. (Port of test_hooks.py.)
 */

import { expect, test } from "bun:test";
import { mkdtempSync, mkdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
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

test("session-replay: prints this project's rules at startup, nothing after a compaction", async () => {
  const d = realpathSync(mkdtempSync(join(tmpdir(), "replay-")));
  try {
    mkdirSync(join(d, "rules"));
    writeFileSync(join(d, "rules", d.replace(/[/.]/g, "-") + ".md"), "- 改动必须基于 dev 分支而非 main ×3 (最近 2026-09-01)\n");
    const env = { CCOBS_DIR: d, HERDR_WORKSPACE_ID: "" };
    const out = await run("session-replay.ts", { cwd: d, source: "startup" }, env);
    expect(out).toContain("<rolled-up-rules>");
    expect(out).toContain("改动必须基于 dev 分支而非 main ×3");
    expect(await run("session-replay.ts", { cwd: d, source: "compact" }, env)).toBe("");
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
