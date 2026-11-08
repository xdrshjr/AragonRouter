import { MODEL_ID_MAX_LENGTH } from '@/lib/model-catalog';
import type { Protocol } from '@/lib/types';
import {
  classifyCredentialStatus,
  isBadKeyProblem,
  isCredentialFailure,
  isQuotaOrBillingProblem,
  needsBodySniff,
  type CredentialOutcomeKind,
} from './health';

/**
 * The pure half of the inference leg: which model to call, what to send, and what the
 * answer means. Nothing here touches the network, the database or a clock, so every rule
 * of `spec.md` §3.3 is unit-testable without a server.
 *
 * Sending lives in `inference.ts`.
 */

/** Cheap, small models first: a probe costs money on every key of a 1000-key pool. */
const CHEAP_HINT = /haiku|mini|nano|flash|small|instant|lite|turbo|4o-mini/i;
/**
 * Models that cannot answer a chat message: excluded before any ranking happens.
 *
 * Branches joined once rather than one long literal, so the source stays inside the
 * project's 100-column limit (the same reason `health.ts` splits its word lists).
 */
const EXCLUDED_MODEL_PATTERN = new RegExp(
  [
    'embed',
    'whisper',
    '\\btts\\b',
    'dall-?e',
    'moderation',
    'rerank',
    'stable-diffusion',
    'sora',
    'transcribe',
    'realtime',
    'audio',
    'search-preview',
    '-image$',
    '^image-',
    '-image-',
  ].join('|'),
  'i',
);
/** A model of the provider's own family is the safest thing to call through it. */
const PROTOCOL_HINTS: Readonly<Record<Protocol, RegExp>> = {
  anthropic: /claude|anthropic/i,
  openai: /gpt|openai|\bo[134]\b/i,
};
/** Anything chat-shaped, used to prefer a conversation model over an unknown id. */
const CHAT_HINT =
  /chat|claude|gpt|gemini|deepseek|qwen|glm|llama|mistral|grok|kimi|sonnet|opus|codestral|command/i;

/** Candidate models one inference leg may try; each one is a real, billed call. */
export const PROBE_MODEL_CANDIDATES_MAX = 2;
/** Model ids kept from one `/v1/models` answer; the rest only inflate the ranking. */
export const PROBE_MODEL_LIST_MAX = 50;
/** The whole prompt. One token in, one token out: the cheapest call an API allows. */
export const PROBE_PROMPT_TEXT = 'ping';
export const PROBE_MAX_TOKENS = 1;

/** One model the inference leg may call, and where the id came from. */
export interface ProbeModelChoice {
  modelId: string;
  source: 'listed' | 'default';
}

/** `spec.md` §3.3.1: drop, bucket, keep the upstream's own order inside a bucket. */
export function rankProbeModels(modelIds: readonly string[], protocol: Protocol): string[] {
  const native = PROTOCOL_HINTS[protocol];
  const buckets: string[][] = [[], [], [], []];
  const seen = new Set<string>();
  for (const raw of modelIds) {
    const id = typeof raw === 'string' ? raw.trim() : '';
    if (id.length === 0 || id.length > MODEL_ID_MAX_LENGTH) continue;
    if (seen.has(id)) continue;
    seen.add(id);
    if (EXCLUDED_MODEL_PATTERN.test(id)) continue;
    const nativeMatch = native.test(id);
    const tier = nativeMatch ? (CHEAP_HINT.test(id) ? 0 : 1) : CHAT_HINT.test(id) ? 2 : 3;
    (buckets[tier] as string[]).push(id);
  }
  return buckets.flat();
}

/**
 * Ordered candidates for one inference leg.
 *
 * The configured default is appended last and only when the provider listed no model of
 * its own protocol family: calling `claude-3-5-haiku-latest` at a provider that never
 * listed it buys a guaranteed 400/404, which the probe would have to read as "unknown"
 * anyway. Fewer than two usable candidates is fine - an empty list is not (the caller
 * then reports `no_model` and books nothing).
 */
export function chooseProbeModels(
  listed: readonly string[],
  protocol: Protocol,
  fallbackModel: string | null,
): ProbeModelChoice[] {
  const ranked = rankProbeModels(listed, protocol);
  const native = PROTOCOL_HINTS[protocol];
  const hasNative = ranked.some((id) => native.test(id));
  const choices: ProbeModelChoice[] = ranked
    .slice(0, PROBE_MODEL_CANDIDATES_MAX)
    .map((modelId) => ({ modelId, source: 'listed' as const }));
  const fallback = fallbackModel?.trim() ?? '';
  const isFallbackUsable = fallback.length > 0 && fallback.length <= MODEL_ID_MAX_LENGTH;
  const usableFallback = !hasNative && isFallbackUsable;
  if (usableFallback && !choices.some((choice) => choice.modelId === fallback)) {
    choices.push({ modelId: fallback, source: 'default' });
  }
  return choices.slice(0, PROBE_MODEL_CANDIDATES_MAX);
}

/** Anthropic shape: no `stream` field at all, so the upstream cannot stream by accident. */
export function buildProbeMessagesBody(modelId: string): Record<string, unknown> {
  return {
    model: modelId,
    max_tokens: PROBE_MAX_TOKENS,
    messages: [{ role: 'user', content: PROBE_PROMPT_TEXT }],
  };
}

export function buildProbeChatBody(modelId: string): Record<string, unknown> {
  return {
    model: modelId,
    max_tokens: PROBE_MAX_TOKENS,
    stream: false,
    messages: [{ role: 'user', content: PROBE_PROMPT_TEXT }],
  };
}

/** Fallback payload: some OpenAI-compatible providers only accept `max_completion_tokens`. */
export function buildProbeChatAltBody(modelId: string): Record<string, unknown> {
  return {
    model: modelId,
    max_completion_tokens: PROBE_MAX_TOKENS,
    stream: false,
    messages: [{ role: 'user', content: PROBE_PROMPT_TEXT }],
  };
}

/** Fields a 400 complains about when the probe payload itself is the problem. */
const PARAMETER_COMPLAINT_PATTERN = new RegExp(
  [
    'max_tokens',
    'max_completion_tokens',
    'unsupported (parameter|value)',
    'unknown (parameter|field)',
  ].join('|'),
  'i',
);

/** True when a 400 names a request field the probe payload used (o-series `max_tokens`). */
export function isParameterComplaint(bodyText: string): boolean {
  return PARAMETER_COMPLAINT_PATTERN.test(bodyText);
}

/** What the body of a chat answer says, independently of how it is classified. */
export interface CompletionRead {
  /** The upstream really produced content: the key can spend. */
  answered: boolean;
  /** The `error` text of an error-shaped body, clipped; `null` when there is none. */
  errorMessage: string | null;
}

const DETAIL_MAX = 200;

/** Flatten, clip. Secrets are already scrubbed by the caller (see `inference.ts`). */
function clipDetail(text: string): string {
  const flat = text.replace(/\s+/g, ' ').trim();
  return flat.length > DETAIL_MAX ? flat.slice(0, DETAIL_MAX) : flat;
}

function readErrorMessage(payload: Record<string, unknown>): string | null {
  const error = payload.error;
  if (typeof error === 'string') return error.trim() || null;
  if (error !== null && typeof error === 'object') {
    const message = (error as { message?: unknown }).message;
    if (typeof message === 'string' && message.trim().length > 0) return message;
  }
  const message = payload.message;
  return typeof message === 'string' && message.trim().length > 0 ? message : null;
}

/** `spec.md` §3.3.4 steps 1-2: parse the body and decide whether it produced content. */
export function readCompletion(protocol: Protocol, bodyText: string): CompletionRead {
  let payload: unknown;
  try {
    payload = JSON.parse(bodyText);
  } catch {
    return { answered: false, errorMessage: null };
  }
  if (payload === null || typeof payload !== 'object') {
    return { answered: false, errorMessage: null };
  }
  const record = payload as Record<string, unknown>;
  const content = protocol === 'anthropic' ? record.content : record.choices;
  // Content wins over an error field: some upstreams echo `error: null` on success.
  if (Array.isArray(content) && content.length > 0) return { answered: true, errorMessage: null };
  return { answered: false, errorMessage: readErrorMessage(record) };
}

/** What one leg-B answer means for the key, in the vocabulary `health.ts` already owns. */
export interface ProbeAnswer {
  kind: CredentialOutcomeKind;
  /** True only for a kind that may be booked against the key (see `spec.md` INV-3). */
  decisive: boolean;
  /** True when the upstream produced content: the call succeeded. */
  answered: boolean;
  /** Redacted preview of what the upstream said; `''` when there is nothing to add. */
  detail: string;
  /** True when a 400 complains about the probe payload instead of the key. */
  parameterComplaint: boolean;
  retryAfterMs: number | null;
}

export interface ClassifyProbeAnswerInput {
  protocol: Protocol;
  status: number;
  /** Body text, already redacted by the caller. */
  bodyText: string;
  /** Only consulted on a 404, where an HTML page says nothing about the key. */
  contentType?: string | null;
  retryAfter?: string | null;
  now?: number;
}

function answer(
  kind: CredentialOutcomeKind,
  decisive: boolean,
  detail: string,
  extra: Partial<ProbeAnswer> = {},
): ProbeAnswer {
  return {
    kind,
    decisive,
    answered: kind === 'ok',
    detail: clipDetail(detail),
    parameterComplaint: false,
    retryAfterMs: null,
    ...extra,
  };
}

/**
 * The judgment matrix of `spec.md` §3.3.3.
 *
 * Two invariants are load-bearing:
 *  - `error` can only come from a status code or the transport, never from the body of a
 *    200. A proxy that wraps its upstream's 5xx in a 200 must not cost a good key 30 s of
 *    cooldown (`spec.md` G-2b / AC-18).
 *  - The order of the status branches is `classifyCredentialStatus`'s, not a new one
 *    (`spec.md` INV-2): a 403 for a model the key may not use is `model_denied`, not
 *    `invalid`.
 */
export function classifyProbeAnswer(input: ClassifyProbeAnswerInput): ProbeAnswer {
  const { status } = input;
  const body = input.bodyText ?? '';
  if (status >= 200 && status < 300) {
    const read = readCompletion(input.protocol, body);
    if (read.answered) return answer('ok', false, '');
    const detail = read.errorMessage ?? body;
    // 3a / 3b / 3c of §3.3.4, in that order and nothing else.
    if (isQuotaOrBillingProblem(body)) return answer('exhausted', true, detail);
    if (isBadKeyProblem(body)) return answer('invalid', true, detail);
    return answer('request', false, detail);
  }
  // 405 / 501 say "this endpoint is not offered here", exactly like the connectivity leg
  // reads them (`probe.ts`'s INCONCLUSIVE_STATUSES). `classifyCredentialStatus` would call a
  // 501 a transport error because it is >= 500; for a probe endpoint that is the wrong
  // reading, and it would cost a good key five minutes of cooldown, so the matrix of
  // `spec.md` §3.3.3 wins for these two statuses only.
  if (status === 405 || status === 501) return answer('request', false, '');
  const sniffed = needsBodySniff(status, input.contentType) ? body : '';
  const verdict = classifyCredentialStatus({
    status,
    bodyText: sniffed,
    retryAfter: input.retryAfter,
    now: input.now,
  });
  // A non-2xx that maps to `ok` (304) still produced no content: nothing was learned.
  const kind: CredentialOutcomeKind = verdict.kind === 'ok' ? 'request' : verdict.kind;
  return {
    kind,
    decisive: isCredentialFailure(kind),
    answered: false,
    detail: clipDetail(sniffed),
    parameterComplaint: status === 400 && isParameterComplaint(sniffed),
    retryAfterMs: verdict.retryAfterMs ?? null,
  };
}
