import { expect, test } from "bun:test";
import { ClaudeAdapter } from "./claude.ts";
import type { LensEvent } from "../events.ts";

const base = { sessionId: "11111111-2222-3333-4444-555555555555", cwd: "/work/tea-shop", version: "9.9.9" };
const at = (second: number) => new Date(Date.UTC(2030, 0, 1, 8, 0, second)).toISOString();
const usage = { input_tokens: 10, cache_read_input_tokens: 900, cache_creation_input_tokens: 90, output_tokens: 40, output_tokens_details: { thinking_tokens: 5 } };
const assistant = (second: number, id: string, content: unknown[], extra: object = {}) => ({
  ...base, type: "assistant", timestamp: at(second), uuid: `a-${second}`,
  message: { id, model: "claude-test-1", role: "assistant", content, usage, stop_reason: "tool_use" }, ...extra,
});
const toolResult = (second: number, id: string, content: unknown, extra: object = {}) => ({
  ...base, type: "user", timestamp: at(second), message: { role: "user", content: [{ type: "tool_result", tool_use_id: id, content }] }, ...extra,
});

function run(rows: object[], adapter = new ClaudeAdapter()): LensEvent[] {
  return rows.flatMap((row) => adapter.push(JSON.stringify(row)));
}

const rows = [
  { ...base, type: "user", timestamp: at(0), origin: { kind: "human" }, message: { role: "user", content: "Count the oolong tins" } },
  { ...base, type: "api-request", timestamp: at(1) },
  assistant(3, "msg_1", [{ type: "thinking", thinking: "Look at the shelf file." }]),
  assistant(4, "msg_1", [{ type: "tool_use", id: "toolu_1", name: "REPL", input: { code: "ls shelf" } }]),
  toolResult(4, "toolu_1", "(dispatched #1)"),
  {
    ...base, type: "assistant", timestamp: at(6), isVirtual: true, uuid: "v-1",
    message: { id: "v-1", model: "<synthetic>", content: [{ type: "tool_use", id: "repl_1", name: "Bash", input: { command: "ls shelf" } }] },
  },
  toolResult(6, "repl_1", "", { isVirtual: true, toolUseResult: { stdout: "oolong-a\noolong-b", stderr: "" } }),
  assistant(9, "msg_2", [{ type: "text", text: "Two tins." }]),
  { ...base, type: "system", subtype: "turn_duration", timestamp: at(10), durationMs: 10000 },
  { ...base, type: "user", timestamp: at(20), message: { role: "user", content: "And the jasmine?" } },
  assistant(22, "msg_3", [{ type: "tool_use", id: "toolu_2", name: "Read", input: { file_path: "/work/tea-shop/jasmine.txt" } }]),
  { ...base, type: "user", timestamp: at(23), message: { role: "user", content: [{ type: "text", text: "[Request interrupted by user]" }] } },
  { ...base, type: "system", subtype: "compact_boundary", timestamp: at(30), compactMetadata: { trigger: "manual", preTokens: 5000, durationMs: 4000 } },
  { ...base, type: "user", timestamp: at(30), isCompactSummary: true, message: { role: "user", content: "Summary: tins counted." } },
];

test("splits turns and steps, and counts each message once", () => {
  const events = run(rows);
  expect(events.filter((event) => event.type === "turn-start").length).toBe(2);
  const steps = events.filter((event) => event.type === "step-start");
  expect(steps.map((event) => [event.turn, event.step])).toEqual([[1, 1], [1, 2], [2, 1]]);
  expect(steps[0]!.time).toBe(Date.parse(at(1)));
  expect(steps[1]!.time).toBe(Date.parse(at(6)));
  const first = events.filter((event) => event.type === "assistant" && event.id === "msg_1");
  expect(first.length).toBe(2);
  expect(first[1]).toMatchObject({ turn: 1, step: 1, usage: { input: 10, cacheRead: 900, cacheWrite: 90, output: 40, reasoning: 5 } });
});

test("links a script's inner command to the script call and reads its output", () => {
  const events = run(rows);
  expect(events.find((event) => event.type === "sub-call")).toMatchObject({ parentCallId: "toolu_1", callId: "repl_1", name: "Bash" });
  expect(events.find((event) => event.type === "tool-result" && event.callId === "repl_1")).toMatchObject({ text: "oolong-a\noolong-b" });
});

test("closes turns: complete, then interrupted", () => {
  const ends = run(rows).filter((event) => event.type === "turn-end");
  expect(ends.map((event) => [event.turn, event.reason])).toEqual([[1, "complete"], [2, "interrupted"]]);
});

test("joins the compaction boundary with its summary", () => {
  expect(run(rows).find((event) => event.type === "compaction")).toMatchObject({
    turn: null, trigger: "manual", preTokens: 5000, durationMs: 4000, summary: "Summary: tins counted.",
  });
});

test("reads a subagent transcript as sub-calls of the call that started it", () => {
  const events = run([
    { ...base, isSidechain: true, type: "user", timestamp: at(0), message: { role: "user", content: "Weigh the tins" } },
    assistant(2, "msg_s1", [{ type: "tool_use", id: "toolu_s1", name: "Bash", input: { command: "weigh" } }], { isSidechain: true }),
    toolResult(3, "toolu_s1", "120 g", { isSidechain: true }),
  ], new ClaudeAdapter({ parentCallId: "toolu_agent" }));
  expect(events.map((event) => event.type)).toEqual(["sub-call", "tool-result"]);
  expect(events[0]).toMatchObject({ parentCallId: "toolu_agent", callId: "toolu_s1" });
});

test("ignores lines it cannot read", () => {
  expect(new ClaudeAdapter().push("{not json")).toEqual([]);
  expect(new ClaudeAdapter().push("42")).toEqual([]);
});
