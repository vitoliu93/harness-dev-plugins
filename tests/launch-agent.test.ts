import { expect, test } from "bun:test";
import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

test.each(["", "workspace-1"])("launch with workspace %j", (workspace) => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "launch-agent-")));
  try {
    writeFileSync(join(dir, "prompt.txt"), "write the result\n");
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
      { cwd: dir, env: { ...process.env, PATH: `${dir}:${process.env.PATH}`, HERDR_TEST_LOG: log, HERDR_WORKSPACE_ID: workspace, LAUNCH_AGENT_ENV: "" } },
    );
    expect(run.exitCode, run.stderr.toString()).toBe(0);
    expect(JSON.parse(run.stdout.toString())).toEqual({
      agent_name: "hydrogen", tab_id: "t1", pane_id: "p1", agent_status: "working",
    });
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
      { cwd: dir, env: { ...process.env, PATH: `${dir}:${process.env.PATH}`, HERDR_TEST_LOG: log, HERDR_WORKSPACE_ID: "", LAUNCH_AGENT_ENV: "", AGENTS_CONFIG: join(dir, "agents.json"), CCOBS_DIR: dir, LAUNCH_AGENT_EFFORT: "max" } },
    );
    expect(run.exitCode, run.stderr.toString()).toBe(0);
    expect(JSON.parse(run.stdout.toString()).route_id).toBe("codex:x");
    expect(readFileSync(log, "utf8")).toContain("agent start dev --kind codex --pane p1 -- --dangerously-bypass-hook-trust -m x -c model_reasoning_effort=max --extra");
  } finally {
    rmSync(dir, { force: true, recursive: true });
  }
});
