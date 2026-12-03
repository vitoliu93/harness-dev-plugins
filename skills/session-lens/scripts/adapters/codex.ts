import { clip, type Adapter, type Block, type LensEvent, type Usage } from "../events.ts";

type Json = Record<string, any>;

const INJECTED_TEXT: [RegExp, string][] = [
  [/^# AGENTS\.md instructions/, "agents-md"],
  [/^<environment_context>/, "environment"],
  [/^<(user_instructions|turn_aborted|subagent_notification|skill|permissions instructions)\b/, "harness"],
];
const INJECTED_PROVENANCE: Record<string, string> = { agents_md: "agents-md", harness: "environment" };

function parts(content: unknown): { text: string; images: number } {
  if (typeof content === "string") return { text: content, images: 0 };
  if (!Array.isArray(content)) return { text: "", images: 0 };
  const texts: string[] = [];
  let images = 0;
  for (const item of content) {
    if (typeof item?.text === "string" && item.type !== "encrypted_content") texts.push(item.text);
    else if (item?.type === "input_image" || item?.type === "image") images += 1;
  }
  return { text: texts.join("\n"), images };
}

function usageOf(raw: Json | undefined): Usage | undefined {
  if (!raw || typeof raw.input_tokens !== "number") return undefined;
  const cacheRead = raw.cached_input_tokens ?? 0;
  return {
    input: Math.max(0, raw.input_tokens - cacheRead),
    cacheRead,
    cacheWrite: raw.cache_write_input_tokens ?? 0,
    output: raw.output_tokens ?? 0,
    ...(typeof raw.reasoning_output_tokens === "number" ? { reasoning: raw.reasoning_output_tokens } : {}),
  };
}

function reasoningText(payload: Json): string {
  const texts: string[] = [];
  for (const list of [payload.summary, payload.content]) {
    if (!Array.isArray(list)) continue;
    for (const item of list) if (typeof item?.text === "string" && item.text !== "") texts.push(item.text);
  }
  return texts.join("\n\n");
}

function failed(text: string, raw: unknown): boolean {
  if (/^Script failed/.test(text) || /^Process exited with code [1-9]/m.test(text)) return true;
  if (typeof raw !== "string" || !raw.startsWith("{")) return false;
  try {
    const exit = JSON.parse(raw).metadata?.exit_code;
    return typeof exit === "number" && exit !== 0;
  } catch {
    return false;
  }
}

/** Codex CLI rollout (~/.codex/sessions/YYYY/MM/DD/rollout-<time>-<session>.jsonl). */
export class CodexAdapter implements Adapter {
  private turn = 0;
  private step = 0;
  private open = false;
  private trigger = "user";
  private anchor = 0;
  private current: { step: number; id: string } | null = null;
  private lastUsage = "";
  private records = false;
  private lastCompaction = -Infinity;
  private model: string | undefined;
  private provider: string | undefined;
  private metaSent = false;
  private userTexts = new Set<string>();

  push(line: string): LensEvent[] {
    let row: Json;
    try {
      row = JSON.parse(line);
    } catch {
      return [];
    }
    const payload: Json = row?.payload;
    if (typeof row !== "object" || row === null || typeof payload !== "object" || payload === null) return [];
    const time = typeof row.timestamp === "string" ? Date.parse(row.timestamp) : NaN;
    const at = Number.isFinite(time) ? time : this.anchor;
    const out: LensEvent[] = [];

    switch (row.type) {
      case "session_meta":
        this.sessionMeta(payload, out);
        break;
      case "turn_context":
        if (typeof payload.model === "string") this.model = payload.model;
        break;
      case "compacted":
        this.compaction(at, typeof payload.message === "string" && payload.message !== "" ? payload.message : undefined, out);
        break;
      case "event_msg":
        this.event(payload, at, out);
        break;
      case "token_usage_record":
        this.records = true;
        this.usage(payload.usage, JSON.stringify(payload.thread_token_usage ?? payload.usage), at, out);
        break;
      case "response_item":
        this.item(payload, at, out);
        break;
    }
    return out;
  }

  private sessionMeta(payload: Json, out: LensEvent[]): void {
    if (this.metaSent) return;
    this.metaSent = true;
    if (typeof payload.model_provider === "string") this.provider = payload.model_provider;
    out.push({
      type: "meta", source: "codex",
      ...(typeof (payload.id ?? payload.session_id) === "string" ? { sessionId: payload.id ?? payload.session_id } : {}),
      ...(typeof payload.cwd === "string" ? { cwd: payload.cwd } : {}),
      ...(typeof payload.cli_version === "string" ? { version: payload.cli_version } : {}),
    });
  }

  private event(payload: Json, at: number, out: LensEvent[]): void {
    switch (payload.type) {
      case "task_started": {
        if (this.open) out.push({ type: "turn-end", turn: this.turn, time: this.anchor || at, reason: "superseded" });
        this.turn += 1;
        this.step = 0;
        this.open = true;
        this.current = null;
        this.anchor = at;
        this.userTexts.clear();
        const trigger = payload.turn_attribution?.turn_trigger;
        this.trigger = typeof trigger === "string" && trigger !== "composer" ? trigger : "user";
        out.push({ type: "turn-start", turn: this.turn, time: at });
        break;
      }
      case "task_complete":
        this.close(at, "complete", out);
        break;
      case "turn_aborted":
        this.close(at, payload.reason === "replaced" ? "superseded" : "interrupted", out);
        break;
      case "token_count":
        if (payload.info && !this.records) this.usage(payload.info.last_token_usage, JSON.stringify(payload.info.total_token_usage), at, out);
        break;
      case "user_message":
        if (typeof payload.message === "string") this.user(payload.message, Array.isArray(payload.images) ? payload.images.length : 0, at, out);
        break;
      case "context_compacted":
        if (at - this.lastCompaction > 5000) this.compaction(at, undefined, out);
        break;
    }
  }

  private close(at: number, reason: "complete" | "interrupted" | "superseded", out: LensEvent[]): void {
    if (!this.open) return;
    this.open = false;
    this.current = null;
    out.push({ type: "turn-end", turn: this.turn, time: at, reason });
  }

  private compaction(at: number, summary: string | undefined, out: LensEvent[]): void {
    this.lastCompaction = at;
    out.push({ type: "compaction", turn: this.open ? this.turn : null, time: at, ...(summary === undefined ? {} : { summary }) });
  }

  private ensureTurn(at: number, out: LensEvent[]): void {
    if (this.open) return;
    if (this.turn === 0) {
      this.turn = 1;
      out.push({ type: "turn-start", turn: 1, time: at });
    }
    this.open = true;
  }

  private ensureStep(at: number, out: LensEvent[]): { step: number; id: string } {
    this.ensureTurn(at, out);
    if (this.current === null) {
      this.step += 1;
      this.current = { step: this.step, id: `codex-${this.turn}-${this.step}` };
      out.push({ type: "step-start", turn: this.turn, step: this.step, time: this.anchor || at });
    }
    return this.current;
  }

  private usage(raw: Json | undefined, key: string, at: number, out: LensEvent[]): void {
    const usage = usageOf(raw);
    if (usage === undefined || key === this.lastUsage) return;
    this.lastUsage = key;
    const step = this.ensureStep(at, out);
    this.current = null;
    out.push({
      type: "assistant", turn: this.turn, step: step.step, time: at, id: step.id, blocks: [], usage,
      ...(this.model === undefined ? {} : { model: this.model, provider: this.provider ?? "openai" }),
    });
  }

  private user(text: string, images: number, at: number, out: LensEvent[]): void {
    if (text === "" && images === 0) return;
    if (this.userTexts.has(text)) return;
    this.userTexts.add(text);
    if (!this.open && this.turn === 0) this.ensureTurn(at, out);
    this.anchor = at;
    out.push({ type: "user", turn: this.turn, time: at, text, images, origin: this.trigger });
  }

  private item(payload: Json, at: number, out: LensEvent[]): void {
    const type = payload.type;
    if (type === "message") {
      const { text, images } = parts(payload.content);
      if (payload.role === "assistant") {
        if (text !== "") this.assistant(at, [{ kind: "text", text }], out);
      } else if (payload.role === "user") {
        const provenance = payload.internal_chat_message_metadata_passthrough?.content_item_metadata?.[0]?.provenance?.type;
        let producer = typeof provenance === "string" ? INJECTED_PROVENANCE[provenance] ?? (provenance === "user" ? undefined : provenance) : undefined;
        if (typeof provenance !== "string") producer = INJECTED_TEXT.find(([pattern]) => pattern.test(text))?.[1];
        if (producer === undefined) this.user(text, images, at, out);
        else if (text !== "") out.push({ type: "context", turn: this.turn, time: at, producer, ...clip(text) } as LensEvent);
      } else if (payload.role === "developer" && text !== "") {
        out.push({ type: "context", turn: this.turn, time: at, producer: "developer", ...clip(text) } as LensEvent);
      }
    } else if (type === "reasoning") {
      const text = reasoningText(payload);
      if (text !== "") this.assistant(at, [{ kind: "reasoning", text }], out);
    } else if (typeof type === "string" && type.endsWith("_call_output")) {
      const callId = payload.call_id;
      if (typeof callId !== "string") return;
      const raw = payload.output;
      const text = typeof raw === "string" ? raw : parts(raw).text;
      this.anchor = at;
      out.push({ type: "tool-result", callId, time: at, isError: failed(text, raw) || payload.success === false, ...clip(text) });
    } else if (typeof type === "string" && type.endsWith("_call")) {
      const callId = payload.call_id ?? payload.id;
      if (typeof callId !== "string") return;
      const { type: _type, id: _id, call_id: _callId, status: _status, internal_chat_message_metadata_passthrough: _meta, ...rest } = payload;
      const args = typeof payload.arguments === "string" ? payload.arguments : typeof payload.input === "string" ? payload.input
        : JSON.stringify(payload.arguments ?? payload.action ?? rest);
      const name = typeof payload.name === "string" ? payload.name : type.slice(0, -"_call".length);
      this.assistant(at, [{ kind: "tool-call", callId, name, args }], out);
    }
  }

  private assistant(at: number, blocks: Block[], out: LensEvent[]): void {
    const step = this.ensureStep(at, out);
    out.push({ type: "assistant", turn: this.turn, step: step.step, time: at, id: step.id, blocks });
  }
}
