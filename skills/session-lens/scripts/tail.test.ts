import { afterAll, expect, test } from "bun:test";
import { appendFileSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import type { Adapter, LensEvent } from "./events.ts";
import { LineReader, Session } from "./tail.ts";

const dir = mkdtempSync(path.join(os.tmpdir(), "session-lens-test-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const echo = (): Adapter => ({
  push: (line: string): LensEvent[] => [{ type: "context", turn: 0, time: 0, text: line, producer: "test" }],
});

test("holds back a half-written line until it is complete", () => {
  const file = path.join(dir, "half.jsonl");
  writeFileSync(file, "one\ntw");
  const reader = new LineReader(file);
  const lines: string[] = [];
  reader.read((line) => lines.push(line));
  expect(lines).toEqual(["one"]);
  appendFileSync(file, "o\nthree 茶\n");
  reader.read((line) => lines.push(line));
  expect(lines).toEqual(["one", "two", "three 茶"]);
});

test("numbers events in arrival order and tells listeners only the new ones", () => {
  const file = path.join(dir, "live.jsonl");
  const side = path.join(dir, "side.jsonl");
  writeFileSync(file, "a\nb\n");
  const sideLogs: { file: string; create: () => Adapter }[] = [];
  const session = new Session({ source: "test", file, create: echo, sideLogs: () => sideLogs });
  expect(session.events.map((event) => event.seq)).toEqual([0, 1]);
  const heard: number[][] = [];
  session.listeners.add((events) => heard.push(events.map((event) => event.seq)));
  session.poll();
  expect(heard).toEqual([]);
  appendFileSync(file, "c\n");
  writeFileSync(side, "s\n");
  sideLogs.push({ file: side, create: echo });
  session.poll();
  expect(heard).toEqual([[2, 3]]);
});
