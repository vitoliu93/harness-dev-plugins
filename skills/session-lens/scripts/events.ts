// The one contract between session formats and the views.
// An adapter turns one agent's session log into these events; the page folds them.

export interface Usage {
  /** Prompt tokens billed at full price: not read from cache, not written to it. */
  input: number;
  cacheRead: number;
  cacheWrite: number;
  output: number;
  reasoning?: number;
}

export type Block =
  | { kind: "text"; text: string }
  | { kind: "reasoning"; text: string }
  | { kind: "tool-call"; callId: string; name: string; args: string }
  | { kind: "image" };

export type TurnEndReason = "complete" | "interrupted" | "error" | "superseded";

export type LensEvent =
  | { type: "meta"; source: string; sessionId?: string; cwd?: string; title?: string; version?: string }
  | { type: "turn-start"; turn: number; time: number }
  | { type: "user"; turn: number; time: number; text: string; images: number; origin: string }
  | { type: "context"; turn: number; time: number; text: string; producer: string }
  | { type: "step-start"; turn: number; step: number; time: number }
  /** Several events may carry one id: blocks append, time and usage take the latest. */
  | {
      type: "assistant"; turn: number; step: number; time: number; id: string; blocks: Block[];
      usage?: Usage; model?: string; provider?: string; error?: string;
    }
  /** A call made inside another call: a script's inner command, a subagent's tool. */
  | { type: "sub-call"; parentCallId: string; callId: string; name: string; args: string; time: number }
  | { type: "tool-result"; callId: string; time: number; text: string; isError: boolean; truncated?: boolean }
  | { type: "retry"; turn: number; time: number; attempt: number; maxAttempts?: number; delayMs?: number; error: string }
  | {
      type: "compaction"; turn: number | null; time: number; durationMs?: number; trigger?: string;
      preTokens?: number; summary?: string;
    }
  | { type: "turn-end"; turn: number; time: number; reason: TurnEndReason; error?: string };

export type SeqEvent = LensEvent & { seq: number };

export interface Adapter {
  /** One complete log line in, zero or more events out. Lines arrive in file order. */
  push(line: string): LensEvent[];
}

export const RESULT_LIMIT = 400_000;

export function clip(text: string): { text: string; truncated?: true } {
  return text.length > RESULT_LIMIT ? { text: text.slice(0, RESULT_LIMIT), truncated: true } : { text };
}
