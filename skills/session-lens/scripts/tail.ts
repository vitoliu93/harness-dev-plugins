import { closeSync, openSync, readSync, statSync } from "node:fs";
import type { Adapter, SeqEvent } from "./events.ts";
import type { SessionSource } from "./adapters/index.ts";

const CHUNK = 1 << 20;

/** Reads the complete lines appended to one file since the last call. */
export class LineReader {
  private offset = 0;
  private rest = "";
  private readonly decoder = new TextDecoder();
  constructor(readonly file: string) {}

  read(onLine: (line: string) => void): void {
    let size: number;
    try {
      size = statSync(this.file).size;
    } catch {
      return;
    }
    if (size < this.offset) {
      this.offset = 0;
      this.rest = "";
    }
    if (size === this.offset) return;
    const fd = openSync(this.file, "r");
    try {
      const buffer = Buffer.allocUnsafe(CHUNK);
      while (this.offset < size) {
        const count = readSync(fd, buffer, 0, Math.min(CHUNK, size - this.offset), this.offset);
        if (count <= 0) break;
        this.offset += count;
        const text = this.rest + this.decoder.decode(buffer.subarray(0, count), { stream: true });
        const lines = text.split("\n");
        this.rest = lines.pop() ?? "";
        for (const line of lines) if (line !== "") onLine(line);
      }
    } finally {
      closeSync(fd);
    }
  }
}

export type Listener = (events: SeqEvent[]) => void;

export class Session {
  readonly events: SeqEvent[] = [];
  readonly listeners = new Set<Listener>();
  private readonly main: { reader: LineReader; adapter: Adapter };
  private readonly sides = new Map<string, { reader: LineReader; adapter: Adapter }>();

  constructor(private readonly source: SessionSource) {
    this.main = { reader: new LineReader(source.file), adapter: source.create() };
    this.poll();
  }

  poll(): void {
    const fresh: SeqEvent[] = [];
    const drain = (log: { reader: LineReader; adapter: Adapter }) => {
      log.reader.read((line) => {
        for (const event of log.adapter.push(line)) fresh.push({ ...event, seq: this.events.length + fresh.length });
      });
    };
    drain(this.main);
    for (const side of this.source.sideLogs?.() ?? []) {
      let log = this.sides.get(side.file);
      if (log === undefined) {
        log = { reader: new LineReader(side.file), adapter: side.create() };
        this.sides.set(side.file, log);
      }
      drain(log);
    }
    if (fresh.length === 0) return;
    for (const event of fresh) this.events.push(event);
    for (const listener of this.listeners) listener(fresh);
  }
}
