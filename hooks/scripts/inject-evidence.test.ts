import { expect, test } from "bun:test";
import { scan, verdict } from "./inject-evidence.ts";

const inject = (text: string) => JSON.stringify({ type: "attachment", attachment: { type: "hook_additional_context", content: [text] } });
const say = (text: string, input?: object) => JSON.stringify({ type: "assistant", message: { content: [{ type: "text", text }, ...(input ? [{ type: "tool_use", input }] : [])] } });

test("a hook counts as followed only when a later turn does what it asked", () => {
  const got = scan([
    say("[LEARN] feedback: too early, before the injection"),
    inject("<learn-convention>…</learn-convention>"),
    inject("<plan-anchor>\nContext was just compacted.\n</plan-anchor>"),
    inject("<todo-convention>…</todo-convention>"),
    say("[LEARN] feedback: ship it", { command: "rg -n retry src" }),
  ].join("\n"));
  expect(Object.fromEntries(got)).toEqual({ "session-replay/learn": true, "session-replay/todo": false });
});

test("verdict", () => {
  expect(verdict(19, 19)).toBe("thin");
  expect(verdict(100, 10)).toBe("keep");
  expect(verdict(100, 9)).toBe("remove");
});
