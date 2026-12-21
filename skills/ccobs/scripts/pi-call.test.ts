import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdtempSync, rmSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { deepseekPeak, extractJson, piCall, resolveModel } from "./pi-call.ts";

const DIR = mkdtempSync(join(tmpdir(), "pi-call-test-"));
const SAVED = process.env.CCOBS_DIR;

beforeAll(() => {
  process.env.CCOBS_DIR = DIR;
  writeFileSync(
    join(DIR, "llm.json"),
    JSON.stringify({ default: "prov/base:low", distill: "prov/distill" }),
  );
});
afterAll(() => {
  if (SAVED === undefined) delete process.env.CCOBS_DIR;
  else process.env.CCOBS_DIR = SAVED;
  rmSync(DIR, { recursive: true, force: true });
});

test("resolveModel: named scenario wins, unknown falls back to default", () => {
  expect(resolveModel("distill")).toBe("prov/distill");
  expect(resolveModel("nobody-configured-this")).toBe("prov/base:low");
});

test("resolveModel: allowDefault=false needs its own key", () => {
  // An image handed to a text-only default model is worse than no vision.
  expect(resolveModel("vision", false)).toBeNull();
  expect(resolveModel("distill", false)).toBe("prov/distill");
});

test("extractJson digs the object out of fences and prose", () => {
  expect(extractJson('{"a":1}')).toEqual({ a: 1 });
  expect(extractJson('```json\n{"a":1}\n```')).toEqual({ a: 1 });
  expect(extractJson('好的，结果是：{"a":1}。完毕')).toEqual({ a: 1 });
  expect(() => extractJson("no object here")).toThrow();
});

test("piCall: an oversized prompt is refused before spawn", async () => {
  // Over ARG_MAX, Bun.spawn throws E2BIG and the caller fails open silently.
  // The point of the guard is the stderr line, so this must not reach pi.
  const t0 = Date.now();
  expect(await piCall("x".repeat(1_000_000), { model: "prov/never-called" })).toBeNull();
  expect(Date.now() - t0).toBeLessThan(1000); // no process was started
});

// Last on purpose: it removes the config the tests above rely on.
test("resolveModel: no llm.json means null, never a built-in model", () => {
  unlinkSync(join(DIR, "llm.json"));
  expect(resolveModel("distill")).toBeNull();
});

test("piCall: tools stay off unless the caller asks", async () => {
  // The hermetic flags are what keep a cron-run model from touching the box.
  // 只有 distill 会开,而且只开只读那四个。这里退化了是悄悄的提权,
  // 所以断言直接打在 pi 真正收到的 argv 上。
  const seen: string[][] = [];
  const realSpawn = Bun.spawn;
  // @ts-expect-error test double
  Bun.spawn = (argv: string[]) => { seen.push(argv); throw new Error("no launch"); };
  try {
    await piCall("hi", { model: "prov/m" });
    await piCall("hi", { model: "prov/m", tools: ["read", "grep"] });
  } finally { Bun.spawn = realSpawn; }
  expect(seen).toHaveLength(2);
  expect(seen[0]).toContain("--no-tools");
  expect(seen[1]).not.toContain("--no-tools");
  expect(seen[1][seen[1].indexOf("--tools") + 1]).toBe("read,grep");
  // the rest of the seal holds either way
  for (const argv of seen) expect(argv).toContain("--no-context-files");
});

test("deepseekPeak follows Beijing weekday peak hours", () => {
  const at = (iso: string) => deepseekPeak(new Date(iso));
  expect(at("2026-12-21T01:00:00Z")).toBe(true); // Mon 09:00 BJ
  expect(at("2026-12-21T03:59:00Z")).toBe(true); // Mon 11:59
  expect(at("2026-12-21T04:00:00Z")).toBe(false); // Mon 12:00
  expect(at("2026-12-21T06:30:00Z")).toBe(true); // Mon 14:30
  expect(at("2026-12-21T10:00:00Z")).toBe(false); // Mon 18:00
  expect(at("2026-12-20T00:59:00Z")).toBe(false); // Sun 08:59
  expect(at("2026-12-19T02:00:00Z")).toBe(false); // Sat 10:00
  expect(at("2026-12-25T23:00:00Z")).toBe(false); // Sat 07:00 BJ, Fri in UTC
});
