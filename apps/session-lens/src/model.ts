// Folds the event stream into the two snapshots the vendored views read.
import type { Block, SeqEvent, Usage } from "../../../skills/session-lens/scripts/events.ts";
import { buildTurns } from "../vendor/dsh/stats/stats-aggregate.ts";
import { newState, stepMetrics } from "../vendor/dsh/stats/stats-fold.ts";
import type { StatsCall, StatsSnapshot } from "../vendor/dsh/stats/stats-contract.ts";
import type { TrajectorySnapshot } from "../vendor/dsh/trajectory/trajectory-contract.ts";

export interface SessionMeta {
  source: string;
  sessionId?: string;
  cwd?: string;
  title?: string;
  version?: string;
  model?: string;
}

export interface Model {
  meta: SessionMeta;
  trajectory: TrajectorySnapshot;
  stats: StatsSnapshot;
}

interface Call {
  callId: string;
  name: string;
  args: string;
  time: number;
  parent?: string;
  owner?: Assistant;
  children: Call[];
}

interface Assistant {
  kind: "assistant";
  seq: number;
  time: number;
  turn: number;
  step: number;
  blocks: any[];
  usage?: any;
  providerMetadata?: { provider: string; model: string };
  timing?: any;
  interrupted?: true;
  error?: string;
  calls: Call[];
  text: string;
}

interface Result { seq: number; time: number; text: string; isError: boolean }
interface StepInfo { turn: number; step: number; seq: number; start: number; retry?: any; retries: number }
interface TurnInfo { turn: number; start?: number; end?: number; reason?: string; prompt?: string; origin?: string }

const ARGS = {} as any;
const ANSWER_PREVIEW = 240;
const BODY_LIMIT = 16_000;

function usageView(usage: Usage) {
  return {
    inputTokens: usage.input,
    cacheReadTokens: usage.cacheRead,
    cacheWriteTokens: usage.cacheWrite,
    outputTokens: usage.output,
    ...(usage.reasoning === undefined ? {} : { reasoningTokens: usage.reasoning }),
  };
}

function viewBlock(block: Block): any {
  if (block.kind === "tool-call") return { kind: "tool-call", callId: block.callId, name: block.name, argsRaw: block.args };
  if (block.kind === "image") return { kind: "other", block: { type: "image" } };
  return block;
}

function parseArgs(raw: string): Record<string, unknown> | null {
  try {
    const value = JSON.parse(raw);
    return typeof value === "object" && value !== null && !Array.isArray(value) ? value : null;
  } catch {
    return null;
  }
}

function hint(args: Record<string, unknown> | null, raw: string): string | null {
  if (args === null) return raw === "" ? null : raw.split("\n")[0]!.slice(0, 160);
  for (const key of ["description", "command", "cmd", "file_path", "path", "pattern", "query", "url", "prompt", "skill"]) {
    const value = args[key];
    if (typeof value === "string" && value !== "") return value.split("\n")[0]!.slice(0, 160);
  }
  return null;
}

function lineCount(text: string): number {
  if (text === "") return 0;
  let lines = 0;
  for (let i = 0; i < text.length; i += 1) if (text.charCodeAt(i) === 10) lines += 1;
  return text.charCodeAt(text.length - 1) === 10 ? lines : lines + 1;
}

export function buildModel(events: readonly SeqEvent[]): Model {
  const meta: SessionMeta = { source: "" };
  const turns = new Map<number, TurnInfo>();
  const steps = new Map<string, StepInfo>();
  const assistants = new Map<string, Assistant>();
  const calls = new Map<string, Call>();
  const results = new Map<string, Result>();
  const pendingRetry = new Map<number, { count: number; last: any }>();
  const nodes: any[] = [];
  const locations = new Map<number, any>();
  const requests: any[] = [];
  const statsNodes: any[] = [];
  let lastTurn = 0;

  const turnOf = (turn: number): TurnInfo => {
    let info = turns.get(turn);
    if (info === undefined) {
      info = { turn };
      turns.set(turn, info);
    }
    if (turn > lastTurn) lastTurn = turn;
    return info;
  };
  const turnLocation = (turn: number) => ({ kind: "turn", turn: { turn, status: "unknown", steps: [] } });

  for (const event of events) {
    switch (event.type) {
      case "meta": {
        for (const key of ["source", "sessionId", "cwd", "title", "version"] as const) {
          const value = event[key];
          if (value !== undefined) meta[key] = value;
        }
        break;
      }
      case "turn-start":
        turnOf(event.turn).start = event.time;
        break;
      case "user": {
        const info = turnOf(event.turn);
        if (info.prompt === undefined) {
          info.prompt = event.text;
          info.origin = event.origin;
        }
        nodes.push({
          kind: "user", seq: event.seq, time: event.time, source: { kind: event.origin },
          content: [{ type: "text", text: event.text }, ...Array.from({ length: event.images }, () => ({ type: "image" }))],
        });
        locations.set(event.seq, turnLocation(event.turn));
        break;
      }
      case "context":
        nodes.push({
          kind: "context", seq: event.seq, time: event.time, source: { kind: event.producer },
          content: [{ type: "text", text: event.text }],
          producer: { role: "system", name: event.producer }, form: null,
        });
        if (event.turn > 0) locations.set(event.seq, turnLocation(event.turn));
        break;
      case "step-start": {
        const retry = pendingRetry.get(event.turn);
        pendingRetry.delete(event.turn);
        steps.set(`${event.turn}:${event.step}`, {
          turn: event.turn, step: event.step, seq: event.seq, start: event.time,
          retries: retry?.count ?? 0, ...(retry === undefined ? {} : { retry: retry.last }),
        });
        turnOf(event.turn);
        break;
      }
      case "assistant": {
        let node = assistants.get(event.id);
        if (node === undefined) {
          node = { kind: "assistant", seq: event.seq, time: event.time, turn: event.turn, step: event.step, blocks: [], calls: [], text: "" };
          assistants.set(event.id, node);
          nodes.push(node);
        }
        node.time = Math.max(node.time, event.time);
        if (event.usage !== undefined) node.usage = usageView(event.usage);
        if (event.model !== undefined) {
          node.providerMetadata = { provider: event.provider ?? "", model: event.model };
          meta.model = event.model;
        }
        if (event.error !== undefined) {
          node.error = event.error;
          node.interrupted = true;
        }
        for (const block of event.blocks) {
          node.blocks.push(viewBlock(block));
          if (block.kind === "text") node.text += (node.text === "" ? "" : "\n") + block.text;
          if (block.kind === "tool-call") {
            const call: Call = { callId: block.callId, name: block.name, args: block.args, time: event.time, owner: node, children: [] };
            calls.set(block.callId, call);
            node.calls.push(call);
          }
        }
        break;
      }
      case "sub-call":
        if (!calls.has(event.callId)) {
          calls.set(event.callId, {
            callId: event.callId, name: event.name, args: event.args, time: event.time, parent: event.parentCallId, children: [],
          });
        }
        break;
      case "tool-result":
        results.set(event.callId, { seq: event.seq, time: event.time, text: event.text, isError: event.isError });
        break;
      case "retry": {
        const previous = pendingRetry.get(event.turn);
        pendingRetry.set(event.turn, { count: (previous?.count ?? 0) + 1, last: event });
        break;
      }
      case "compaction": {
        const started = event.time - (event.durationMs ?? 0);
        const summary = event.summary === undefined ? undefined : [{ type: "text", text: event.summary }];
        requests.push({
          purpose: "compaction", turn: event.turn, step: 0, startSeq: event.seq, startedAt: started, completedAt: event.time,
          status: "complete", ...(summary === undefined ? {} : { summary }),
        });
        const turn = event.turn ?? (lastTurn || 1);
        statsNodes.push({
          key: `compaction:${event.seq}`, kind: "compaction", id: String(event.seq), target: "stats", anchorSeq: event.seq,
          location: { kind: "session" },
          data: {
            kind: "compaction",
            metrics: {
              compactionId: String(event.seq), turn, startTime: started, endTime: event.time,
              wall: event.durationMs ?? null, running: false, context: null, output: null, cacheHit: null,
              cacheRead: null, cacheWrite: null, provider: null, model: null,
              shadowedTokens: event.preTokens ?? null, summaryChars: event.summary?.length ?? null, error: null,
            },
          },
        });
        break;
      }
      case "turn-end": {
        const info = turnOf(event.turn);
        info.end = event.time;
        info.reason = event.reason;
        break;
      }
    }
  }

  for (const call of calls.values()) {
    if (call.parent === undefined) continue;
    calls.get(call.parent)?.children.push(call);
  }
  for (const call of calls.values()) call.children.sort((left, right) => left.time - right.time);

  const closed = (turn: number): boolean => turns.get(turn)?.end !== undefined || turn < lastTurn;
  // A script's inner command is logged once, when it ends: its start is not recorded.
  const startOf = (call: Call): number | null => {
    if (call.parent === undefined) return call.time;
    const result = results.get(call.callId);
    return result !== undefined && result.time <= call.time ? null : call.time;
  };
  const toBlock = (call: Call, turn: number, step: number): any => {
    const result = results.get(call.callId);
    const subCalls = call.children.map((child) => toBlock(child, turn, step));
    const parent = call.parent === undefined ? {} : { parentCallId: call.parent };
    if (result === undefined) {
      return { phase: "start", callId: call.callId, ...parent, name: call.name, turn, step, time: startOf(call) ?? call.time, subCalls, args: ARGS, argsRaw: call.args };
    }
    return {
      kind: "tool-result", seq: result.seq, time: result.time, callId: call.callId, ...parent, name: call.name, args: ARGS,
      call: { name: call.name, argsRaw: call.args }, callTime: startOf(call),
      content: [{ type: "text", text: result.text }], isError: result.isError, subCalls,
    };
  };

  const runningCalls: any[] = [];
  const ordered = [...assistants.values()];
  ordered.forEach((node, index) => {
    const info = steps.get(`${node.turn}:${node.step}`);
    node.timing = { stepStartTime: info?.start ?? null, firstTokenTime: null, completedTime: node.time };
    const blocks = node.calls.map((call) => toBlock(call, node.turn, node.step));
    for (const block of blocks) {
      if (block.kind === "tool-result") nodes.push(block);
      else if (!closed(node.turn)) runningCalls.push(block);
    }
    if (info !== undefined) {
      requests.push({
        purpose: "assistant", turn: node.turn, step: node.step, startSeq: info.seq, startedAt: info.start,
        completedAt: node.time, status: node.error === undefined ? "complete" : "error",
        ...(node.error === undefined ? {} : { error: node.error }),
        ...(node.usage === undefined ? {} : { usage: node.usage }),
        ...(node.providerMetadata === undefined ? {} : { providerMetadata: node.providerMetadata }),
        resultSeq: node.seq,
        ...(info.retry === undefined ? {} : {
          retry: info.retry.attempt, maxRetries: info.retry.maxAttempts, retryDelayMs: info.retry.delayMs,
          ...(node.error === undefined ? { error: info.retry.error } : {}),
        }),
      });
    }

    const next = ordered[index + 1];
    const state: any = newState(node.turn, node.step);
    state.startSeq = info?.seq ?? node.seq;
    state.startTime = info?.start ?? null;
    state.messageTime = node.time;
    state.usage = node.usage ?? null;
    state.retries = info?.retries ?? 0;
    state.interrupted = node.interrupted === true;
    const flat: { call: Call; inner: boolean }[] = [];
    const walk = (call: Call, inner: boolean) => {
      flat.push({ call, inner });
      for (const child of call.children) walk(child, true);
    };
    for (const call of node.calls) walk(call, false);
    const record: Record<string, StatsCall> = {};
    const tally: Record<string, number> = {};
    let end = node.time;
    let open = 0;
    for (const { call, inner } of flat) {
      const result = results.get(call.callId);
      const args = parseArgs(call.args);
      const before = typeof args?.old_string === "string" ? args.old_string : null;
      const after = typeof args?.new_string === "string" ? args.new_string : typeof args?.content === "string" && call.name === "Write" ? args.content : null;
      const edited = before !== null || after !== null;
      tally[call.name] = (tally[call.name] ?? 0) + 1;
      if (result === undefined) {
        if (!inner) open += 1;
      } else {
        end = Math.max(end, result.time);
        if (result.isError) state.toolErrors += 1;
        if (!inner) state.toolPairs += 1;
      }
      record[call.callId] = {
        callId: call.callId, seq: result?.seq ?? node.seq, name: call.name, hint: hint(args, call.args),
        chars: result === undefined ? null : result.text.length, lines: result === undefined ? null : lineCount(result.text),
        error: result?.isError === true,
        added: edited ? lineCount(after ?? "") : null, removed: edited ? lineCount(before ?? "") : null,
        before: edited ? before ?? "" : null, after: edited ? after ?? "" : null,
        args: call.args, inner,
        text: result === undefined ? null : result.text.slice(0, BODY_LIMIT),
        truncated: result !== undefined && result.text.length > BODY_LIMIT,
        ms: result === undefined || startOf(call) === null ? null : Math.max(0, result.time - startOf(call)!),
        startedAt: startOf(call), endedAt: startOf(call) === null ? null : result?.time ?? null,
      };
    }
    if (flat.length > 0) {
      state.calls = record;
      state.tools = tally;
    }
    const done = closed(node.turn) || (next !== undefined && next.turn === node.turn);
    if (done) state.toolMissing = open;
    else state.toolOpen = open;
    state.ended = open === 0 || done;
    state.endTime = state.ended ? (next !== undefined && next.turn === node.turn ? Math.min(end, steps.get(`${next.turn}:${next.step}`)?.start ?? end) : end) : null;
    if (node.text.trim() !== "") {
      const text = node.text.trim();
      state.answer = text.slice(0, ANSWER_PREVIEW);
      state.answerBody = text.slice(0, BODY_LIMIT);
      state.answerTruncated = text.length > BODY_LIMIT;
    }
    const metrics: any = stepMetrics(state);
    // Wall time the step spent in tools: overlapping and nested calls count once.
    if (metrics.toolWall !== null) metrics.tool = metrics.toolWall;
    statsNodes.push({
      key: `step:${node.turn}:${node.step}`, kind: "step", id: `${node.turn}:${node.step}`, target: "stats", anchorSeq: node.seq,
      location: { kind: "session" }, data: { kind: "step", metrics },
    });
  });

  for (const info of turns.values()) {
    if (info.prompt !== undefined) {
      statsNodes.push({
        key: `prompt:${info.turn}`, kind: "prompt", id: String(info.turn), target: "stats", anchorSeq: 0, location: { kind: "session" },
        data: { kind: "prompt", turn: info.turn, prompt: info.prompt.trim().slice(0, 2_000), images: [], source: info.origin ?? "user", sender: null },
      });
    }
    if (info.end !== undefined) {
      statsNodes.push({
        key: `end:${info.turn}`, kind: "end", id: String(info.turn), target: "stats", anchorSeq: 0, location: { kind: "session" },
        data: { kind: "end", turn: info.turn, closeKind: info.reason === "interrupted" ? "interrupted" : null, endTime: info.end },
      });
    }
  }

  if (meta.title === undefined) {
    const first = [...turns.values()].find((info) => info.prompt !== undefined && info.prompt.trim() !== "");
    if (first !== undefined) meta.title = first.prompt!.trim().split("\n")[0]!.slice(0, 80);
  }
  nodes.sort((left, right) => left.seq - right.seq);
  requests.sort((left, right) => left.startSeq - right.startSeq);
  const statTurns = buildTurns(statsNodes);
  return {
    meta,
    trajectory: {
      eventNodes: nodes, eventLocations: locations, requests, callSchemas: new Map(), partial: null, runningCalls,
    } as unknown as TrajectorySnapshot,
    stats: { turns: statTurns, stepCount: statTurns.reduce((sum, turn) => sum + turn.steps.length, 0) },
  };
}
