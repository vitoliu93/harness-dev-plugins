import { expect, test } from "bun:test";
import type { LensEvent, SeqEvent } from "../../../skills/session-lens/scripts/events.ts";
import { buildModel } from "./model.ts";

const T = 1_900_000_000_000;
const usage = { input: 10, cacheRead: 900, cacheWrite: 90, output: 40 };
const list: LensEvent[] = [
  { type: "meta", source: "claude-code", sessionId: "s-1", cwd: "/work/tea-shop", title: "Tin count" },
  { type: "turn-start", turn: 1, time: T },
  { type: "user", turn: 1, time: T, text: "Count the oolong tins", images: 0, origin: "user" },
  { type: "step-start", turn: 1, step: 1, time: T + 1_000 },
  { type: "assistant", turn: 1, step: 1, time: T + 3_000, id: "m1", blocks: [{ kind: "reasoning", text: "Look." }], usage, model: "claude-test-1", provider: "anthropic" },
  { type: "assistant", turn: 1, step: 1, time: T + 4_000, id: "m1", blocks: [{ kind: "tool-call", callId: "c1", name: "Bash", args: '{"command":"ls shelf"}' }], usage },
  { type: "sub-call", parentCallId: "c1", callId: "c1-inner", name: "Read", args: '{"file_path":"shelf.txt"}', time: T + 5_000 },
  { type: "tool-result", callId: "c1-inner", time: T + 5_000, text: "oolong-a", isError: false },
  { type: "tool-result", callId: "c1", time: T + 6_000, text: "oolong-a\noolong-b", isError: false },
  { type: "step-start", turn: 1, step: 2, time: T + 6_000 },
  { type: "assistant", turn: 1, step: 2, time: T + 9_000, id: "m2", blocks: [{ kind: "text", text: "Two tins." }], usage: { input: 5, cacheRead: 1_000, cacheWrite: 0, output: 8 } },
  { type: "turn-end", turn: 1, time: T + 10_000, reason: "complete" },
  { type: "turn-start", turn: 2, time: T + 20_000 },
  { type: "user", turn: 2, time: T + 20_000, text: "And the jasmine?", images: 0, origin: "user" },
  { type: "step-start", turn: 2, step: 1, time: T + 20_500 },
  { type: "assistant", turn: 2, step: 1, time: T + 22_000, id: "m3", blocks: [{ kind: "tool-call", callId: "c2", name: "Read", args: "{}" }], usage },
];
const events: SeqEvent[] = list.map((event, seq) => ({ ...event, seq }));

test("merges one message's events and pairs calls with results", () => {
  const { trajectory, meta } = buildModel(events);
  expect(meta).toMatchObject({ title: "Tin count", model: "claude-test-1" });
  const nodes = trajectory.eventNodes as any[];
  const first = nodes.find((node) => node.kind === "assistant" && node.step === 1 && node.turn === 1);
  expect(first.blocks.map((block: any) => block.kind)).toEqual(["reasoning", "tool-call"]);
  expect(first.usage).toEqual({ inputTokens: 10, cacheReadTokens: 900, cacheWriteTokens: 90, outputTokens: 40 });
  const result = nodes.find((node) => node.kind === "tool-result" && node.callId === "c1");
  expect(result.callTime).toBe(T + 4_000);
  expect(result.subCalls.map((call: any) => [call.callId, call.callTime])).toEqual([["c1-inner", null]]);
  expect((trajectory.runningCalls as any[]).map((call) => call.callId)).toEqual(["c2"]);
  expect((trajectory.requests as any[]).map((request) => [request.turn, request.step, request.startedAt - T])).toEqual([[1, 1, 1_000], [1, 2, 6_000], [2, 1, 20_500]]);
});

test("measures steps and turns for the statistics table", () => {
  const { stats } = buildModel(events);
  expect(stats.stepCount).toBe(3);
  const [one, two] = stats.turns;
  expect(one).toMatchObject({ turn: 1, prompt: "Count the oolong tins", context: 1_005, output: 48, model: 6_000, tool: 2_000, wall: 8_000, running: false });
  expect(one!.steps[0]).toMatchObject({ context: 1_000, output: 40, model: 3_000, tool: 2_000, cacheHit: 0.9 });
  expect(one!.steps[0]!.tools).toEqual([{ name: "Bash", count: 1 }, { name: "Read", count: 1 }]);
  expect(two).toMatchObject({ turn: 2, running: true });
  expect(two!.steps[0]).toMatchObject({ toolPending: 1, running: true });
});

test("an earlier turn is closed even when its last call has no result", () => {
  const later: SeqEvent[] = [
    ...events,
    { type: "turn-start", turn: 3, time: T + 40_000, seq: events.length },
    { type: "user", turn: 3, time: T + 40_000, text: "Next", images: 0, origin: "user", seq: events.length + 1 },
  ];
  const model = buildModel(later);
  expect(model.trajectory.runningCalls).toEqual([]);
  expect(model.stats.turns[1]!.running).toBe(false);
});
