import { clip, type Adapter, type Block, type LensEvent, type Usage } from "../events.ts";

const CONTEXT_ATTACHMENTS = new Set([
  "hook_additional_context", "hook_success", "hook_blocking_error", "hook_stopped_continuation",
  "queued_command", "file", "edited_text_file", "invoked_skills", "compact_file_reference", "nested_memory",
]);
const INTERRUPTED = "[Request interrupted by user";

type Json = Record<string, any>;

function contentText(content: unknown): { text: string; images: number } {
  if (typeof content === "string") return { text: content, images: 0 };
  if (!Array.isArray(content)) return { text: "", images: 0 };
  const parts: string[] = [];
  let images = 0;
  for (const block of content) {
    if (block?.type === "text" && typeof block.text === "string") parts.push(block.text);
    else if (block?.type === "image") images += 1;
  }
  return { text: parts.join("\n"), images };
}

function usageOf(raw: Json | undefined): Usage | undefined {
  if (!raw || typeof raw.input_tokens !== "number") return undefined;
  const reasoning = raw.output_tokens_details?.thinking_tokens;
  return {
    input: raw.input_tokens,
    cacheRead: raw.cache_read_input_tokens ?? 0,
    cacheWrite: raw.cache_creation_input_tokens ?? 0,
    output: raw.output_tokens ?? 0,
    ...(typeof reasoning === "number" ? { reasoning } : {}),
  };
}

function attachmentText(attachment: Json): string {
  if (typeof attachment.content?.file?.content === "string") {
    return `${attachment.filename ?? attachment.content.file.filePath ?? ""}\n${attachment.content.file.content}`;
  }
  for (const key of ["content", "prompt", "text", "stdout"]) {
    const value = attachment[key];
    if (typeof value === "string" && value !== "") return value;
    if (Array.isArray(value)) {
      const { text } = contentText(value);
      if (text !== "") return text;
      if (value.every((item) => typeof item === "string")) return value.join("\n");
    }
  }
  const { type: _type, ...rest } = attachment;
  const dump = JSON.stringify(rest);
  return dump === "{}" ? "" : dump;
}

/** A script's inner commands keep their output beside the message, not in it. */
function resultFallback(result: unknown): string {
  if (typeof result === "string") return result;
  if (typeof result !== "object" || result === null) return "";
  const fields = result as Json;
  const streams = [fields.stdout, fields.stderr].filter((value) => typeof value === "string" && value !== "");
  if (streams.length > 0) return streams.join("\n");
  for (const key of ["result", "content", "output"]) {
    const value = fields[key];
    if (typeof value === "string" && value !== "") return value;
    if (Array.isArray(value)) {
      const { text } = contentText(value);
      if (text !== "") return text;
    }
  }
  if (typeof fields.file?.content === "string") return fields.file.content;
  const dump = JSON.stringify(result);
  return dump === "{}" ? "" : dump;
}

/**
 * Claude Code transcript (~/.claude/projects/<dir>/<session>.jsonl).
 * With parentCallId set it reads a subagent transcript instead: every tool the
 * subagent runs becomes a sub-call of the call that started it.
 */
export class ClaudeAdapter implements Adapter {
  private turn = 0;
  private step = 0;
  private open = false;
  private last = 0;
  private requestStart: number | null = null;
  private readonly messages = new Map<string, { turn: number; step: number }>();
  private scriptCall: string | null = null;
  private boundary: Json | null = null;
  private localCommand = false;
  private metaSent = false;
  private title = "";

  constructor(private readonly options: { parentCallId?: string } = {}) {}

  push(line: string): LensEvent[] {
    let row: Json;
    try {
      row = JSON.parse(line);
    } catch {
      return [];
    }
    if (typeof row !== "object" || row === null) return [];
    const sub = this.options.parentCallId;
    if (sub === undefined && row.isSidechain === true) return [];
    const out: LensEvent[] = [];
    const time = typeof row.timestamp === "string" ? Date.parse(row.timestamp) : NaN;
    const at = Number.isFinite(time) ? time : this.last;

    if (sub === undefined) {
      if (!this.metaSent && typeof row.sessionId === "string" && typeof row.cwd === "string") {
        this.metaSent = true;
        out.push({ type: "meta", source: "claude-code", sessionId: row.sessionId, cwd: row.cwd, version: row.version });
      }
      if (row.type === "ai-title" && typeof row.aiTitle === "string" && row.aiTitle !== this.title) {
        this.title = row.aiTitle;
        out.push({ type: "meta", source: "claude-code", title: row.aiTitle });
      }
    }
    if (this.boundary !== null && !(row.type === "user" && row.isCompactSummary === true)) this.flushBoundary(out);

    if (row.type === "api-request") this.requestStart = at;
    else if (row.type === "assistant") this.assistant(row, at, out);
    else if (row.type === "user") this.user(row, at, out);
    else if (sub !== undefined) return out;
    else if (row.type === "system") this.system(row, at, out);
    else if (row.type === "attachment") this.attachment(row, at, out);

    if (Number.isFinite(time)) this.last = Math.max(this.last, time);
    return out;
  }

  private openTurn(at: number, out: LensEvent[]): void {
    if (this.open) out.push({ type: "turn-end", turn: this.turn, time: this.last || at, reason: "superseded" });
    this.turn += 1;
    this.step = 0;
    this.open = true;
    this.requestStart = null;
    out.push({ type: "turn-start", turn: this.turn, time: at });
  }

  private flushBoundary(out: LensEvent[], summary?: string): void {
    const row = this.boundary;
    if (row === null) return;
    this.boundary = null;
    const meta = row.compactMetadata ?? {};
    const time = Date.parse(row.timestamp);
    out.push({
      type: "compaction",
      turn: this.open ? this.turn : null,
      time: Number.isFinite(time) ? time : this.last,
      ...(typeof meta.durationMs === "number" ? { durationMs: meta.durationMs } : {}),
      ...(typeof meta.trigger === "string" ? { trigger: meta.trigger } : {}),
      ...(typeof meta.preTokens === "number" ? { preTokens: meta.preTokens } : {}),
      ...(summary === undefined ? {} : { summary }),
    });
  }

  private user(row: Json, at: number, out: LensEvent[]): void {
    const content = row.message?.content;
    const results = Array.isArray(content) ? content.filter((block) => block?.type === "tool_result") : [];
    for (const block of results) {
      let { text } = contentText(block.content);
      if (text === "") text = resultFallback(row.toolUseResult);
      out.push({ type: "tool-result", callId: String(block.tool_use_id), time: at, isError: block.is_error === true, ...clip(text) });
    }
    if (results.length > 0 || this.options.parentCallId !== undefined) return;
    const { text, images } = contentText(content);
    if (row.isCompactSummary === true) {
      if (this.boundary === null) out.push({ type: "compaction", turn: this.open ? this.turn : null, time: at, summary: text });
      else this.flushBoundary(out, text);
      return;
    }
    if (text === "" && images === 0) return;
    if (text.startsWith("<local-command-caveat>")) this.localCommand = true;
    const local = this.localCommand && /^<(local-command-|command-name>)/.test(text);
    if (!local) this.localCommand = false;
    if (local || row.isMeta === true) {
      out.push({ type: "context", turn: this.turn, time: at, text, producer: local ? "local-command" : "meta" });
      return;
    }
    if (text.startsWith(INTERRUPTED)) {
      if (this.open) {
        this.open = false;
        out.push({ type: "turn-end", turn: this.turn, time: at, reason: "interrupted" });
      }
      return;
    }
    this.openTurn(at, out);
    const origin = typeof row.origin?.kind === "string" ? row.origin.kind : "human";
    out.push({ type: "user", turn: this.turn, time: at, text, images, origin: origin === "human" ? "user" : origin });
  }

  private assistant(row: Json, at: number, out: LensEvent[]): void {
    const message: Json = row.message ?? {};
    const content: Json[] = Array.isArray(message.content) ? message.content : [];
    const sub = this.options.parentCallId;
    const virtual = row.isVirtual === true || message.model === "<synthetic>";
    if (sub !== undefined || virtual) {
      const calls = content.filter((block) => block?.type === "tool_use");
      const parent = virtual ? this.scriptCall ?? sub : sub;
      for (const block of calls) {
        if (parent === undefined || parent === null) continue;
        out.push({
          type: "sub-call", parentCallId: parent, callId: String(block.id), name: String(block.name),
          args: JSON.stringify(block.input ?? {}), time: at,
        });
        if (!virtual && block.name === "REPL") this.scriptCall = String(block.id);
      }
      if (sub !== undefined || calls.length > 0 || row.isApiErrorMessage !== true) return;
    }
    if (!this.open) {
      if (this.turn === 0) this.openTurn(at, out);
      else this.open = true;
    }
    const id = typeof message.id === "string" ? message.id : String(row.uuid);
    let owner = this.messages.get(id);
    if (owner === undefined) {
      this.step += 1;
      owner = { turn: this.turn, step: this.step };
      this.messages.set(id, owner);
      out.push({ type: "step-start", turn: owner.turn, step: owner.step, time: this.requestStart ?? (this.last || at) });
      this.requestStart = null;
    }
    const blocks: Block[] = [];
    for (const block of content) {
      if (block?.type === "text" && typeof block.text === "string") blocks.push({ kind: "text", text: block.text });
      else if (block?.type === "thinking" && typeof block.thinking === "string") {
        blocks.push({ kind: "reasoning", text: block.thinking });
      } else if (block?.type === "tool_use") {
        blocks.push({ kind: "tool-call", callId: String(block.id), name: String(block.name), args: JSON.stringify(block.input ?? {}) });
        if (block.name === "REPL") this.scriptCall = String(block.id);
      } else if (block?.type === "image") blocks.push({ kind: "image" });
    }
    const usage = virtual ? undefined : usageOf(message.usage);
    out.push({
      type: "assistant", turn: owner.turn, step: owner.step, time: at, id, blocks,
      ...(usage === undefined ? {} : { usage }),
      ...(typeof message.model === "string" && !virtual ? { model: message.model, provider: "anthropic" } : {}),
      ...(row.isApiErrorMessage === true ? { error: contentText(content).text || "API error" } : {}),
    });
  }

  private system(row: Json, at: number, out: LensEvent[]): void {
    if (row.subtype === "turn_duration") {
      if (this.turn === 0) return;
      this.open = false;
      out.push({ type: "turn-end", turn: this.turn, time: at, reason: "complete" });
    } else if (row.subtype === "compact_boundary") {
      this.boundary = row;
    } else if (row.subtype === "api_error" && this.turn > 0) {
      out.push({
        type: "retry", turn: this.turn, time: at, attempt: row.retryAttempt ?? 1,
        ...(typeof row.maxRetries === "number" ? { maxAttempts: row.maxRetries } : {}),
        ...(typeof row.retryInMs === "number" ? { delayMs: row.retryInMs } : {}),
        error: String(row.error?.formatted ?? row.error?.message ?? "API error"),
      });
    }
  }

  private attachment(row: Json, at: number, out: LensEvent[]): void {
    const attachment: Json = row.attachment ?? {};
    if (!CONTEXT_ATTACHMENTS.has(attachment.type)) return;
    const text = attachmentText(attachment);
    if (text === "") return;
    const name = typeof attachment.hookName === "string" ? attachment.hookName : attachment.type;
    out.push({ type: "context", turn: this.turn, time: at, producer: name, ...clip(text) } as LensEvent);
  }
}
