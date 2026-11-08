import { getProbeDefaultModel, getProbeInferenceTimeoutMs } from '@/lib/env';
import { upstreamFetch } from '@/lib/egress/dispatch';
import { DIRECT_ATTEMPT, EgressError, type EgressAttempt } from '@/lib/egress/types';
import type { Protocol } from '@/lib/types';
import {
  RELAY_PATHS,
  bufferErrorBody,
  joinUpstreamUrl,
  redactPreview,
  upstreamAuthHeaders,
} from '@/lib/upstream';
import {
  buildProbeChatAltBody,
  buildProbeChatBody,
  buildProbeMessagesBody,
  chooseProbeModels,
  classifyProbeAnswer,
  type ProbeAnswer,
  type ProbeModelChoice,
} from './inference-payload';
import {
  describeInferenceMessage,
  skippedInference,
  type InferenceOutcome,
} from './probe-combine';
import {
  MIN_CALL_BUDGET_MS,
  PROBE_INFERENCE_CALLS_MAX,
  PROBE_LEG_MESSAGE_MAX,
} from './probe-legs';

/**
 * The real-call leg: what a key can actually buy.
 *
 * `GET /v1/models` is free metadata - a provider happily lists models for a key with an
 * empty balance - so a pool built on that answer shows a hundred healthy keys and serves
 * nothing. This leg sends the cheapest call an API allows (one `ping`, `max_tokens: 1`) and
 * lets the answer decide, in the verdict vocabulary `health.ts` already owns.
 *
 * Never throws, never books anything, never writes a log line: `probe.ts` owns the books.
 */

/** The upstream a probe talks to and as whom. The key is only ever held for the call. */
export interface InferenceTarget {
  baseUrl: string;
  protocol: Protocol;
  apiKey: string;
}

export interface InferenceInput {
  target: InferenceTarget;
  /** Model ids the connectivity leg listed; the ranking happens here. */
  listed: readonly string[];
  fetchImpl?: typeof fetch;
  egress?: EgressAttempt;
  /** Overrides `getProbeInferenceTimeoutMs()` (tests use a short budget). */
  timeoutMs?: number;
  /** Overrides the configured fallback model; `null` means "no default at all". */
  fallbackModel?: string | null;
}

/**
 * Characters of the answer inspected for verdict words. Generous next to the 200-character
 * preview kept for the operator, because relay stations bury their quota code deep inside a
 * JSON envelope; bounded because the body itself is read through a capped buffer.
 */
const BODY_SCAN_MAX = 4_096;

interface Attempt {
  answer: ProbeAnswer;
  status: number;
  statusText: string;
  truncated: boolean;
  model: string;
}

/** Either the classified answer of one `POST`, or the finished leg that replaced it. */
type AttemptOutcome = { attempt: Attempt } | { probe: InferenceOutcome };

function redactor(apiKey: string): (value: string) => string {
  return (value) => redactPreview(value, [apiKey], PROBE_LEG_MESSAGE_MAX);
}

function transportFailure(error: unknown, apiKey: string): InferenceOutcome | 'egress' {
  // A node that cannot be dialed says nothing about the key: report "not tested".
  if (error instanceof EgressError) return 'egress';
  const name = error instanceof Error ? error.name : '';
  const text = error instanceof Error ? error.message : String(error);
  const message =
    name === 'TimeoutError' || /timed? ?out/i.test(text)
      ? 'chat check failed: the upstream did not answer within the probe budget'
      : `chat check failed: ${redactPreview(`upstream unreachable: ${text}`, [apiKey], 200)}`;
  return failedProbe(message, null);
}

/** One `POST` with whatever is left of the deadline, read and classified. Never throws. */
async function sendProbe(
  input: InferenceInput,
  choice: ProbeModelChoice,
  deadline: number,
  alternatePayload: boolean,
): Promise<Response | InferenceOutcome> {
  const { target } = input;
  const body =
    target.protocol === 'anthropic'
      ? buildProbeMessagesBody(choice.modelId)
      : alternatePayload
        ? buildProbeChatAltBody(choice.modelId)
        : buildProbeChatBody(choice.modelId);
  const remaining = Math.max(1, deadline - Date.now());
  try {
    return await upstreamFetch(
      joinUpstreamUrl(target.baseUrl, RELAY_PATHS[target.protocol]),
      {
        method: 'POST',
        headers: {
          accept: 'application/json',
          'content-type': 'application/json',
          ...upstreamAuthHeaders(target.protocol, target.apiKey),
        },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(remaining),
        cache: 'no-store',
      },
      { fetchImpl: input.fetchImpl ?? fetch, egress: input.egress ?? DIRECT_ATTEMPT },
    );
  } catch (error) {
    const failure = transportFailure(error, target.apiKey);
    if (failure === 'egress') return egressProbe(choice.modelId);
    return { ...failure, model: choice.modelId };
  }
}

async function readAttempt(
  response: Response,
  input: InferenceInput,
  choice: ProbeModelChoice,
): Promise<Attempt> {
  let text = '';
  let complete = true;
  if (response.body !== null) {
    const buffered = await bufferErrorBody(response.body, redactor(input.target.apiKey));
    text = buffered.text;
    complete = buffered.complete;
  }
  // Redact before judging and before anything is kept: every string that leaves this
  // module has already been scrubbed with the key.
  const safe = redactPreview(text, [input.target.apiKey], BODY_SCAN_MAX);
  const answer = classifyProbeAnswer({
    protocol: input.target.protocol,
    status: response.status,
    bodyText: safe,
    contentType: response.headers.get('content-type'),
    retryAfter: response.headers.get('retry-after'),
    now: Date.now(),
  });
  return {
    answer,
    status: response.status,
    statusText: response.statusText,
    truncated: !complete,
    model: choice.modelId,
  };
}

/** One call attempt, mapped to "here is the answer" or "here is the finished leg". */
async function runAttempt(
  input: InferenceInput,
  choice: ProbeModelChoice,
  deadline: number,
  alternatePayload: boolean,
): Promise<AttemptOutcome> {
  const response = await sendProbe(input, choice, deadline, alternatePayload);
  if (response instanceof Response) return { attempt: await readAttempt(response, input, choice) };
  return { probe: response };
}

function failedProbe(message: string, model: string | null): InferenceOutcome {
  return {
    name: 'inference',
    attempted: true,
    ok: false,
    inconclusive: false,
    status: null,
    latencyMs: null,
    model,
    message,
    truncated: false,
    reason: null,
    verdict: { kind: 'error', status: null, message: null },
  };
}

/** The tunnel failed, so the key was never exercised: "not tested", nothing booked. */
function egressProbe(model: string | null): InferenceOutcome {
  return {
    name: 'inference',
    attempted: false,
    ok: false,
    inconclusive: true,
    status: 503,
    latencyMs: null,
    model,
    message: 'chat check skipped: the egress node could not be dialed',
    truncated: false,
    reason: null,
    verdict: { kind: 'error', status: 503, message: null },
  };
}

function probeFromAttempt(attempt: Attempt, latencyMs: number): InferenceOutcome {
  const { answer } = attempt;
  const message = describeInferenceMessage({
    attempted: true,
    answered: answer.answered,
    decisive: answer.decisive,
    kind: answer.kind,
    status: attempt.status,
    statusText: attempt.statusText,
    detail: answer.detail,
    model: attempt.model,
    latencyMs,
    reason: null,
    parameterComplaint: answer.parameterComplaint,
  });
  return {
    name: 'inference',
    attempted: true,
    ok: answer.answered,
    inconclusive: !answer.answered && !answer.decisive,
    status: attempt.status,
    latencyMs,
    model: attempt.model,
    message,
    truncated: attempt.truncated,
    reason: null,
    verdict: {
      kind: answer.kind,
      status: attempt.status,
      message: null,
      retryAfterMs: answer.retryAfterMs,
    },
  };
}

function isFinal(attempt: Attempt): boolean {
  return attempt.answer.answered || attempt.answer.decisive;
}

/**
 * Run the inference leg once.
 *
 * One wall-clock deadline covers every `POST` this function sends (at most
 * {@link PROBE_INFERENCE_CALLS_MAX}): a per-call timeout would turn a 15 s budget into
 * 45 s against a slow provider, and "one key takes at most 20 s" is arithmetic the operator
 * reads in the console (`spec.md` §3.3.5).
 */
export async function probeInference(input: InferenceInput): Promise<InferenceOutcome> {
  const startedAt = Date.now();
  const deadline = startedAt + getProbeBudget(input);
  const candidates = chooseProbeModels(
    input.listed,
    input.target.protocol,
    input.fallbackModel === undefined
      ? getProbeDefaultModel(input.target.protocol)
      : input.fallbackModel,
  );
  if (candidates.length === 0) return { ...skippedInference('no_model'), latencyMs: 0 };
  let calls = 0;
  let last: Attempt | null = null;
  for (const choice of candidates) {
    if (deadline - Date.now() < MIN_CALL_BUDGET_MS) break;
    const primary = await runAttempt(input, choice, deadline, false);
    calls += 1;
    if ('probe' in primary) return finish(primary.probe, startedAt);
    last = primary.attempt;
    if (isFinal(last)) return finish(probeFromAttempt(last, Date.now() - startedAt), startedAt);
    const retryPayload =
      input.target.protocol === 'openai' &&
      last.answer.parameterComplaint &&
      calls < PROBE_INFERENCE_CALLS_MAX;
    if (!retryPayload) continue;
    if (deadline - Date.now() < MIN_CALL_BUDGET_MS) break;
    const alternate = await runAttempt(input, choice, deadline, true);
    calls += 1;
    if ('probe' in alternate) return finish(alternate.probe, startedAt);
    last = alternate.attempt;
    if (isFinal(last)) return finish(probeFromAttempt(last, Date.now() - startedAt), startedAt);
  }
  if (last === null) return finish(skippedInference('timeout'), startedAt);
  return finish(probeFromAttempt(last, Date.now() - startedAt), startedAt);
}

function getProbeBudget(input: InferenceInput): number {
  return input.timeoutMs ?? getProbeInferenceTimeoutMs();
}

/** Fill in a wall-clock latency for legs that were built before it was known. */
function finish(probe: InferenceOutcome, startedAt: number): InferenceOutcome {
  if (probe.latencyMs !== null) return probe;
  return { ...probe, latencyMs: Math.max(0, Date.now() - startedAt) };
}
