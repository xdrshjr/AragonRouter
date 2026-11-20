import type { FastFailure, ResolvedFastTarget } from '@/lib/agent/types';

/** One fast-model call: a system prompt and one user message, no tools (spec 5.7.2). */
export interface FastCallInput {
  resolved: ResolvedFastTarget;
  system: string;
  user: string;
  maxTokens: number;
  timeoutMs: number;
  signal?: AbortSignal;
  fetchImpl?: typeof fetch;
}

export type FastCallResult =
  | { ok: true; text: string; inputTokens: number | null; outputTokens: number | null; latencyMs: number }
  | { ok: false; reason: FastFailure; detail: string; latencyMs: number };
