import { afterAll, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import type { LensEvent } from "../events.ts";
import { CodexAdapter } from "./codex.ts";
import { locate } from "./index.ts";

const SESSION = "0a1b2c3d-1111-2222-3333-444455556666";
let tick = 0;
const stamp = () => new Date(Date.UTC(2030, 0, 1, 0, 0, tick++)).toISOString();

function row(type: string, payload: object): string {
  return JSON.stringify({ timestamp: stamp(), type, payload });
}
const item = (payload: object) => row("response_item", payload);
const event = (payload: object) => row("event_msg", payload);
const message = (role: string, text: string, provenance?: string) =>
  item({
    type: "message", role, content: [{ type: role === "assistant" ? "output_text" : "input_text", text }],
    ...(provenance === undefined
      ? {}
      : { internal_chat_message_metadata_passthrough: { content_item_metadata: [{ provenance: { type: provenance } }] } }),
  });
const usage = (input: number, cached: number, output: number, reasoning: number) => ({
  input_tokens: input, cached_input_tokens: cached, cache_write_input_tokens: 0, output_tokens: output,
  reasoning_output_tokens: reasoning, total_tokens: input + output,
});

function run(lines: string[]): LensEvent[] {
  const adapter = new CodexAdapter();
  return lines.flatMap((line) => adapter.push(line));
}

const modern = [
  row("session_meta", { id: SESSION, cwd: "/work/demo", cli_version: "9.9.9", model_provider: "acme" }),
  event({ type: "task_started", turn_attribution: { turn_trigger: "user" } }),
  message("developer", "Be brief."),
  message("user", "# AGENTS.md instructions for /work/demo\n\nUse tabs.", "agents_md"),
  row("turn_context", { model: "model-x" }),
  message("user", "List the files.", "user"),
  event({ type: "item_completed", item: { type: "UserMessage" } }),
  item({ type: "reasoning", summary: [{ type: "summary_text", text: "Need a listing." }], encrypted_content: "xx" }),
  item({ type: "reasoning", summary: [], encrypted_content: "yy" }),
  item({ type: "function_call", name: "shell", arguments: '{"cmd":"ls"}', call_id: "c1" }),
  row("token_usage_record", {
    usage: usage(1000, 600, 50, 20), thread_token_usage: usage(1000, 600, 50, 20),
  }),
  item({ type: "function_call_output", call_id: "c1", output: [{ type: "input_text", text: "Process exited with code 2\nboom" }] }),
  event({ type: "token_count", info: { total_token_usage: usage(1000, 600, 50, 20), last_token_usage: usage(1000, 600, 50, 20) } }),
  item({ type: "custom_tool_call", name: "exec", input: "run()", call_id: "c2" }),
  row("token_usage_record", { usage: usage(1100, 1000, 30, 0), thread_token_usage: usage(2100, 1600, 80, 20) }),
  item({ type: "custom_tool_call_output", call_id: "c2", output: "fine" }),
  event({ type: "token_count", info: { total_token_usage: usage(2100, 1600, 80, 20), last_token_usage: usage(1100, 1000, 30, 0) } }),
  message("assistant", "Done."),
  row("token_usage_record", { usage: usage(1200, 1100, 10, 0), thread_token_usage: usage(3300, 2700, 90, 20) }),
  event({ type: "task_complete" }),
  event({ type: "task_started" }),
  message("user", "Now something slow.", "user"),
  item({ type: "web_search_call", id: "ws1", action: { type: "search", query: "q" } }),
  event({ type: "turn_aborted", reason: "interrupted" }),
  event({ type: "task_started" }),
  event({ type: "task_started" }),
  row("compacted", { message: "" }),
];

test("meta, turns and context", () => {
  const events = run(modern);
  expect(events[0]).toEqual({ type: "meta", source: "codex", sessionId: SESSION, cwd: "/work/demo", version: "9.9.9" });
  expect(events.filter((e) => e.type === "turn-start").length).toBe(4);
  const ends = events.filter((e) => e.type === "turn-end").map((e: any) => [e.turn, e.reason]);
  expect(ends).toEqual([[1, "complete"], [2, "interrupted"], [3, "superseded"]]);
  expect(events.filter((e) => e.type === "context").map((e: any) => e.producer)).toEqual(["developer", "agents-md"]);
  const users = events.filter((e) => e.type === "user") as any[];
  expect(users.map((e) => [e.turn, e.text, e.origin])).toEqual([[1, "List the files.", "user"], [2, "Now something slow.", "user"]]);
  expect(events.filter((e) => e.type === "compaction").length).toBe(1);
});

test("steps group one request and normalize usage", () => {
  const events = run(modern);
  const starts = events.filter((e) => e.type === "step-start");
  expect(starts.length).toBe(4);
  const assistants = events.filter((e) => e.type === "assistant") as any[];
  expect(new Set(assistants.filter((e) => e.turn === 1).map((e) => e.id)).size).toBe(3);
  const first = assistants.filter((e) => e.step === 1 && e.turn === 1);
  expect(first.flatMap((e) => e.blocks.map((b: any) => b.kind))).toEqual(["reasoning", "tool-call"]);
  expect(first.at(-1).usage).toEqual({ input: 400, cacheRead: 600, cacheWrite: 0, output: 50, reasoning: 20 });
  expect(first.at(-1).model).toBe("model-x");
  const total = assistants.filter((e) => e.usage).reduce((sum, e) => sum + e.usage.input + e.usage.cacheRead, 0);
  expect(total).toBe(3300);
  const step2 = starts.find((e: any) => e.step === 2) as any;
  const result = events.find((e) => e.type === "tool-result" && e.callId === "c1") as any;
  expect(step2.time).toBe(result.time);
});

test("tool calls and results", () => {
  const events = run(modern);
  const calls = events.flatMap((e) => (e.type === "assistant" ? e.blocks : [])).filter((b) => b.kind === "tool-call") as any[];
  expect(calls.map((b) => [b.callId, b.name, b.args])).toEqual([
    ["c1", "shell", '{"cmd":"ls"}'], ["c2", "exec", "run()"], ["ws1", "web_search", '{"type":"search","query":"q"}'],
  ]);
  const results = events.filter((e) => e.type === "tool-result") as any[];
  expect(results.map((e) => [e.callId, e.isError])).toEqual([["c1", true], ["c2", false]]);
});

test("older logs: usage from token_count, prompt from user_message, context by text", () => {
  const events = run([
    row("session_meta", { id: SESSION }),
    event({ type: "task_started" }),
    message("user", "<environment_context>\n<cwd>/work/demo</cwd>\n</environment_context>"),
    message("user", "Hello"),
    event({ type: "user_message", message: "Hello" }),
    message("assistant", "Hi"),
    event({ type: "token_count", info: { total_token_usage: usage(10, 4, 2, 0), last_token_usage: usage(10, 4, 2, 0) } }),
    event({ type: "token_count", info: { total_token_usage: usage(10, 4, 2, 0), last_token_usage: usage(10, 4, 2, 0) } }),
    event({ type: "token_count", info: null }),
    "not json",
    '{"type":"response_item"}',
    event({ type: "task_complete" }),
  ]);
  expect(events.filter((e) => e.type === "user").length).toBe(1);
  expect(events.filter((e) => e.type === "context").map((e: any) => e.producer)).toEqual(["environment"]);
  const usages = events.filter((e) => e.type === "assistant" && e.usage) as any[];
  expect(usages.length).toBe(1);
  expect(usages[0].usage).toMatchObject({ input: 6, cacheRead: 4, output: 2 });
});

const home = mkdtempSync(path.join(os.tmpdir(), "codex-home-"));
afterAll(() => rmSync(home, { recursive: true, force: true }));

test("locate finds a rollout by id prefix", () => {
  const dir = path.join(home, "sessions", "2030", "01", "01");
  mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `rollout-2030-01-01T00-00-00-${SESSION}.jsonl`);
  writeFileSync(file, "");
  const saved = process.env.CODEX_HOME;
  process.env.CODEX_HOME = home;
  try {
    expect(locate(SESSION.slice(0, 8))?.file).toBe(file);
    expect(locate(SESSION)?.source).toBe("codex");
    expect(locate("ffffffff")).toBeNull();
  } finally {
    if (saved === undefined) delete process.env.CODEX_HOME;
    else process.env.CODEX_HOME = saved;
  }
});
