import { expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

test.each(["", "workspace-1"])("launch with workspace %j", (workspace) => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "launch-agent-")));
  try {
    writeFileSync(join(dir, "prompt.txt"), "write the result\n");
    mkdirSync(join(dir, "runs", "hydrogen"), { recursive: true });
    writeFileSync(join(dir, "runs", "hydrogen", "out.jsonl"), "old run\n");
    writeFileSync(join(dir, "sleep"), "#!/bin/sh\nexit 0\n", { mode: 0o755 });
    writeFileSync(join(dir, "herdr"), `#!/bin/sh
printf '%s\n' "$*" >> "$HERDR_TEST_LOG"
case "$1 $2" in
  'tab create') echo '{"result":{"root_pane":{"pane_id":"p1"},"tab":{"tab_id":"t1"}}}' ;;
  'agent get') echo '{"result":{"agent":{"agent_status":"working"}}}' ;;
esac
`, { mode: 0o755 });

    const log = join(dir, "herdr.log");
    const run = Bun.spawnSync(
      ["/bin/bash", join(import.meta.dir, "../skills/use-agents/scripts/launch-agent.sh"), "hydrogen", "agy", "probe", "prompt.txt", "--", "--model", "gemini-4-hydrogen-medium"],
      { cwd: dir, env: { ...process.env, PATH: `${dir}:${process.env.PATH}`, HERDR_TEST_LOG: log, HERDR_WORKSPACE_ID: workspace, LAUNCH_AGENT_ENV: "", LAUNCH_AGENT_TRANSPORT: "", USE_AGENTS_RUN_DIR: join(dir, "runs") } },
    );
    expect(run.exitCode, run.stderr.toString()).toBe(0);
    expect(JSON.parse(run.stdout.toString())).toEqual({
      agent_name: "hydrogen", tab_id: "t1", pane_id: "p1", agent_status: "working",
    });
    // A Herdr launch does not touch a headless run dir of the same name.
    expect(readFileSync(join(dir, "runs", "hydrogen", "out.jsonl"), "utf8")).toBe("old run\n");
    const create = workspace ? "tab create --workspace workspace-1" : "tab create";
    expect(readFileSync(log, "utf8").trim().split("\n")).toEqual([
      `${create} --cwd ${dir} --label probe --no-focus --env DEVKIT_DELEGATED=1`,
      "agent start hydrogen --kind agy --pane p1 -- --model gemini-4-hydrogen-medium",
      "agent get hydrogen",
      "agent get hydrogen",
      "agent prompt hydrogen write the result",
      "agent send-keys hydrogen Enter",
      "agent get hydrogen",
    ]);
  } finally {
    rmSync(dir, { force: true, recursive: true });
  }
});

test("launch with @alias resolves the route", () => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "launch-agent-")));
  try {
    writeFileSync(join(dir, "prompt.txt"), "go\n");
    writeFileSync(join(dir, "sleep"), "#!/bin/sh\nexit 0\n", { mode: 0o755 });
    writeFileSync(join(dir, "codex"), "#!/bin/sh\nexit 0\n", { mode: 0o755 });
    writeFileSync(join(dir, "herdr"), `#!/bin/sh
printf '%s\\n' "$*" >> "$HERDR_TEST_LOG"
case "$1 $2" in
  'tab create') echo '{"result":{"root_pane":{"pane_id":"p1"},"tab":{"tab_id":"t1"}}}' ;;
  'agent get') echo '{"result":{"agent":{"agent_status":"working"}}}' ;;
esac
`, { mode: 0o755 });
    writeFileSync(join(dir, "agents.json"), JSON.stringify({ version: 1, agents: { sol: { effort: "medium", routes: [
      { id: "codex:x", kind: "codex", cli: "codex", model: "x", use: "normal", args: ["--dangerously-bypass-hook-trust"] },
    ] } } }));
    const log = join(dir, "herdr.log");
    const run = Bun.spawnSync(
      ["/bin/bash", join(import.meta.dir, "../skills/use-agents/scripts/launch-agent.sh"), "dev", "@sol", "probe", "prompt.txt", "--", "--extra"],
      { cwd: dir, env: { ...process.env, PATH: `${dir}:${process.env.PATH}`, HERDR_TEST_LOG: log, HERDR_WORKSPACE_ID: "", LAUNCH_AGENT_ENV: "", AGENTS_CONFIG: join(dir, "agents.json"), CCOBS_DIR: dir, LAUNCH_AGENT_EFFORT: "max", LAUNCH_AGENT_TRANSPORT: "", USE_AGENTS_RUN_DIR: join(dir, "runs") } },
    );
    expect(run.exitCode, run.stderr.toString()).toBe(0);
    expect(JSON.parse(run.stdout.toString()).route_id).toBe("codex:x");
    expect(readFileSync(log, "utf8")).toContain("agent start dev --kind codex --pane p1 -- --dangerously-bypass-hook-trust -m x -c model_reasoning_effort=max --extra");
  } finally {
    rmSync(dir, { force: true, recursive: true });
  }
});

const LAUNCH = join(import.meta.dir, "../skills/use-agents/scripts/launch-agent.sh");
// No Herdr on PATH: only the stub dir and the system bins.
const headless = (dir: string, args: string[], env: Record<string, string> = {}) => Bun.spawnSync(
  ["/bin/bash", LAUNCH, ...args],
  { cwd: dir, env: { HOME: dir, PATH: `${dir}/bin:/usr/bin:/bin`, USE_AGENTS_RUN_DIR: join(dir, "runs"), AGENTS_CONFIG: join(dir, "missing.json"), LAUNCH_AGENT_SETTLE: "1", ...env } },
);
const stubDir = (cli: string, body: string) => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "launch-headless-")));
  mkdirSync(join(dir, "bin"));
  writeFileSync(join(dir, "bin", cli), `#!/bin/sh\n${body}\n`, { mode: 0o755 });
  writeFileSync(join(dir, "prompt.txt"), "write the result\n");
  return dir;
};
const until = async (ok: () => boolean) => { for (let i = 0; i < 100 && !ok(); i++) await Bun.sleep(100); return ok(); };

test("without Herdr, a claude kind runs headless with no agents.json", async () => {
  const dir = stubDir("claude", `printf '%s\\n' "$@" > "$PWD/args"; cat > "$PWD/stdin"; env > "$PWD/env"; sleep 2; echo '{"type":"result"}'`);
  try {
    const run = headless(dir, ["dev", "claude", "probe", "prompt.txt", "--", "--model", "haiku"], { LAUNCH_AGENT_ENV: "FOO=bar" });
    expect(run.exitCode, run.stderr.toString()).toBe(0);
    const out = JSON.parse(run.stdout.toString());
    expect(out).toMatchObject({ agent_name: "dev", transport: "headless", run_dir: join(dir, "runs", "dev"), agent_status: "working" });
    expect(out.tab_id).toBeUndefined();
    // The CLI outlives the launch call and the caller's shell.
    expect(Bun.spawnSync(["kill", "-0", String(out.pid)]).exitCode).toBe(0);
    expect(await until(() => existsSync(join(out.run_dir, "exit")))).toBe(true);
    expect(readFileSync(join(out.run_dir, "exit"), "utf8")).toBe("0");
    expect(readFileSync(join(out.run_dir, "out.jsonl"), "utf8")).toContain('"type":"result"');
    expect(readFileSync(join(dir, "args"), "utf8").trim().split("\n")).toEqual(["-p", "--output-format", "stream-json", "--verbose", "--model", "haiku"]);
    expect(readFileSync(join(dir, "stdin"), "utf8")).toBe("write the result\n");
    const env = readFileSync(join(dir, "env"), "utf8");
    expect(env).toContain("DEVKIT_DELEGATED=1");
    expect(env).toContain("FOO=bar");
  } finally {
    rmSync(dir, { force: true, recursive: true });
  }
});

test("headless codex passes the prompt on stdin and keeps the last message", async () => {
  const dir = stubDir("codex", `printf '%s\\n' "$@" > "$PWD/args"; cat > "$PWD/stdin"`);
  try {
    const run = headless(dir, ["rev", "codex", "probe", "prompt.txt", "--", "-m", "x"]);
    expect(run.exitCode, run.stderr.toString()).toBe(0);
    const runDir = join(dir, "runs", "rev");
    expect(await until(() => existsSync(join(runDir, "exit")))).toBe(true);
    expect(readFileSync(join(dir, "args"), "utf8").trim().split("\n")).toEqual(["exec", "--json", "-m", "x", "-o", join(runDir, "last-message.md"), "-"]);
    expect(readFileSync(join(dir, "stdin"), "utf8")).toBe("write the result\n");
  } finally {
    rmSync(dir, { force: true, recursive: true });
  }
});

test("headless launch reports a CLI that dies at start", () => {
  const dir = stubDir("pi", `echo 'unknown flag --bogus' >&2; exit 3`);
  try {
    const run = headless(dir, ["dev", "pi", "probe", "prompt.txt", "--", "--bogus"]);
    expect(run.exitCode).toBe(2);
    expect(run.stderr.toString()).toContain("exited with 3");
    expect(run.stderr.toString()).toContain("unknown flag --bogus");
  } finally {
    rmSync(dir, { force: true, recursive: true });
  }
});

test("headless launch refuses a name that is still running, an unknown kind, and a forced missing Herdr", () => {
  const dir = stubDir("claude", "sleep 5");
  try {
    expect(headless(dir, ["dev", "claude", "probe", "prompt.txt"]).exitCode).toBe(0);
    const again = headless(dir, ["dev", "claude", "probe", "prompt.txt"]);
    expect(again.exitCode).toBe(1);
    expect(again.stderr.toString()).toContain("still running headless");
    const pid = readFileSync(join(dir, "runs", "dev", "pid"), "utf8").trim();
    Bun.spawnSync(["kill", "-TERM", "--", `-${pid}`]);

    const odd = headless(dir, ["x", "gemini", "probe", "prompt.txt"]);
    expect(odd.exitCode).toBe(1);
    expect(odd.stderr.toString()).toContain("does not know kind 'gemini'");

    const forced = headless(dir, ["y", "claude", "probe", "prompt.txt"], { LAUNCH_AGENT_TRANSPORT: "herdr" });
    expect(forced.exitCode).toBe(1);
    expect(forced.stderr.toString()).toContain("Herdr is unavailable");
  } finally {
    rmSync(dir, { force: true, recursive: true });
  }
});

test("headless transport can be forced with Herdr on PATH; a bad value is refused", () => {
  const dir = stubDir("claude", "exit 0");
  try {
    // The stub Herdr knows only an agent named "taken".
    writeFileSync(join(dir, "bin", "herdr"), "#!/bin/sh\necho \"$*\" >> \"$PWD/herdr.log\"\n[ \"$1 $2 $3\" = 'agent get taken' ]\n", { mode: 0o755 });
    const taken = headless(dir, ["taken", "claude", "probe", "prompt.txt"], { LAUNCH_AGENT_TRANSPORT: "headless" });
    expect(taken.exitCode).toBe(1);
    expect(taken.stderr.toString()).toContain("Herdr already has an agent named taken");
    rmSync(join(dir, "herdr.log"), { force: true });
    const run = headless(dir, ["dev", "claude", "probe", "prompt.txt"], { LAUNCH_AGENT_TRANSPORT: "headless" });
    expect(run.exitCode, run.stderr.toString()).toBe(0);
    // A CLI that exits 0 inside the settle time is reported done.
    expect(JSON.parse(run.stdout.toString())).toMatchObject({ transport: "headless", agent_status: "done" });
    // Herdr was only asked whether it knows the name; nothing ran in it.
    expect(readFileSync(join(dir, "herdr.log"), "utf8")).toBe("agent get dev\n");
    const bad = headless(dir, ["dev", "claude", "probe", "prompt.txt"], { LAUNCH_AGENT_TRANSPORT: "tmux" });
    expect(bad.exitCode).toBe(1);
    expect(bad.stderr.toString()).toContain("must be herdr or headless");
  } finally {
    rmSync(dir, { force: true, recursive: true });
  }
});

test("headless @alias takes the route CLI and reports route_id; cursor maps to cursor-agent", async () => {
  const dir = stubDir("cursor-agent", `printf '%s\\n' "$@" > "$PWD/args"`);
  try {
    writeFileSync(join(dir, "agents.json"), JSON.stringify({ version: 1, agents: { grok: { routes: [
      { id: "cursor:g", kind: "cursor", model: "g", use: "normal" },
    ] } } }));
    writeFileSync(join(dir, "bin", "cursor"), "#!/bin/sh\nexit 0\n", { mode: 0o755 });
    writeFileSync(join(dir, "prompt.txt"), "---\ntitle: card\n---\nbody\n");
    const bunDir = dirname(process.execPath);
    const run = headless(dir, ["g1", "@grok", "probe", "prompt.txt"], { PATH: `${dir}/bin:${bunDir}:/usr/bin:/bin`, AGENTS_CONFIG: join(dir, "agents.json"), CCOBS_DIR: dir });
    expect(run.exitCode, run.stderr.toString()).toBe(0);
    expect(JSON.parse(run.stdout.toString()).route_id).toBe("cursor:g");
    expect(await until(() => existsSync(join(dir, "runs", "g1", "exit")))).toBe(true);
    const args = readFileSync(join(dir, "args"), "utf8");
    expect(args.startsWith("-p\n--output-format\nstream-json\n--trust\n--model\ng\n")).toBe(true);
    // The prompt argument starts with a newline, so front matter cannot read as a flag.
    expect(args.endsWith("\n\n---\ntitle: card\n---\nbody\n")).toBe(true);
  } finally {
    rmSync(dir, { force: true, recursive: true });
  }
});

test("headless launch returns at once even when the caller passes an extra open fd", () => {
  const dir = stubDir("claude", "sleep 6");
  try {
    const t0 = Date.now();
    const run = Bun.spawnSync(["/bin/bash", "-c", `bash "$0" b1 claude x prompt.txt 3>&1 | cat`, LAUNCH],
      { cwd: dir, env: { HOME: dir, PATH: `${dir}/bin:/usr/bin:/bin`, USE_AGENTS_RUN_DIR: join(dir, "runs"), LAUNCH_AGENT_SETTLE: "1" } });
    expect(run.exitCode, run.stderr.toString()).toBe(0);
    expect(Date.now() - t0).toBeLessThan(4000);
    const pid = readFileSync(join(dir, "runs", "b1", "pid"), "utf8").trim();
    Bun.spawnSync(["kill", "-TERM", "--", `-${pid}`]);
  } finally {
    rmSync(dir, { force: true, recursive: true });
  }
});
