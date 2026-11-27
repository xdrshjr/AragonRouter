import { renderInjection } from '@/lib/trace/render';
import type { Composition } from '@/lib/agent/inject/compose';
import type { BudgetPlan } from '@/lib/agent/inject/budget';
import type { TraceRecorder, TraceSpanHandle } from '@/lib/trace/recorder';
import { renderRequestBody } from '@/lib/trace/redact';
import type { TurnOutcome } from '@/lib/agent/types';

/**
 * C-TRACE: the glue between the request path and the collector (spec §5.2).
 *
 * Every function here takes a `TraceRecorder` that may be the shared no-op, and none of them
 * throws: each body is a `try`/`catch` whose failure costs one span, never the request. Keeping
 * this out of `proxy.ts` / `route-relay.ts` is what lets those two files keep their readable
 * shapes - the relay flow stays "pick, send, answer", with one call per phase.
 */

/** Credentials to scrub: everything a request could have echoed back into its own body. */
export type TraceSecrets = readonly (string | null | undefined)[];

/** The client header that says which shell is calling (`claude-cli/0.166.0`). */
const CLIENT_HEADER = 'user-agent';

/**
 * Snap the `agent_applied` code (`r1g2m3`) into counts.
 *
 * It is a display-only code (spec `request_logs.agent_applied`), so parsing it here keeps the
 * header and the panel consistent without a second query for the plan.
 */
export function parseAppliedCode(code: string | null): { reflection: number; gene: number; memory: number } {
  const counts = { reflection: 0, gene: 0, memory: 0 };
  if (!code) return counts;
  for (const match of code.matchAll(/([rgm])(\d+)/g)) {
    const [, letter, digits] = match;
    if (!letter || !digits) continue;
    const value = Number.parseInt(digits, 10);
    if (!Number.isFinite(value)) continue;
    if (letter === 'r') counts.reflection = value;
    if (letter === 'g') counts.gene = value;
    if (letter === 'm') counts.memory = value;
  }
  return counts;
}

/**
 * Step 1 of the timeline: the request arrived (spec §5.2 row 1).
 *
 * The body is stored as a **normalised re-serialisation**, because `parseJsonBody()` has
 * already consumed the request stream by the time `relay()` runs (RV-02). The UI labels it,
 * and `bytes` / `sha256` are computed over exactly this text, not over the client's bytes.
 */
export function recordIngress(
  trace: TraceRecorder | null | undefined,
  input: {
    body: Record<string, unknown>;
    headers: Headers;
    stream: boolean;
    model: string | null;
    protocol: string;
    path: string;
    secrets?: TraceSecrets;
  },
): void {
  try {
    const span = trace?.begin('ingress', 'start', {
      protocol: input.protocol,
      path: input.path,
      stream: input.stream,
      model: input.model,
      client: input.headers.get(CLIENT_HEADER),
    });
    if (!span || !trace) return;
    const rendered = renderRequestBody(input.body, input.headers, input.secrets ?? []);
    trace.attach(span, 'request', rendered.text, {
      mime: 'application/json',
      secrets: input.secrets ?? [],
    });
    span.end('ok');
  } catch (error) {
    report('ingress', error);
  }
}

/**
 * Step 2: the guards that ran before `relay()` (spec §5.2 row 2, RV-08 note).
 *
 * `authorizeModelAccess` / `authorizePlanUsage` answer *before* `relay()` is called, so a
 * refused request never reaches this layer at all. What this span records is the positive
 * case: the request was authorized, and by which tier.
 */
export function recordGuard(
  trace: TraceRecorder | null | undefined,
  detail: Record<string, unknown>,
): void {
  try {
    const span = trace?.begin('guard', 'gate', detail);
    span?.end('ok');
  } catch (error) {
    report('guard', error);
  }
}

/**
 * Step 4: one fast-model (inspector) call (spec §5.2 row 4, §5.5 RV-07).
 *
 * The prompt and the raw reply are the whole point of this span: they are what "the reviewing
 * agent said to the model, and what the model said back" means, and until now they were
 * nowhere in the database (the fast path deliberately writes no `request_logs` row).
 */
export function recordFastCall(
  trace: TraceRecorder | null | undefined,
  input: {
    label: string;
    prompt: string;
    reply: string | null;
    inputTokens: number | null;
    outputTokens: number | null;
    latencyMs: number | null;
    runId?: string | null;
    outcome: 'ok' | 'failed' | 'timeout' | 'skipped';
    reason?: string | null;
    secrets?: TraceSecrets;
  },
): void {
  try {
    const span = trace?.begin('agent_fast', 'fast_call', {
      label: input.label,
      inputTokens: input.inputTokens,
      outputTokens: input.outputTokens,
      latencyMs: input.latencyMs,
      outcome: input.outcome,
      ...(input.reason ? { reason: input.reason } : {}),
    });
    if (!span || !trace) return;
    if (input.runId) span.linkRun(input.runId);
    trace.attach(span, 'fast_request', input.prompt, {
      mime: 'application/json',
      secrets: input.secrets ?? [],
    });
    if (input.reply) {
      trace.attach(span, 'fast_response', input.reply, {
        mime: 'application/json',
        secrets: input.secrets ?? [],
      });
    }
    span.end(input.outcome === 'ok' ? 'ok' : input.outcome === 'skipped' ? 'skipped' : 'failed', input.reason ?? null);
  } catch (error) {
    report('fast_call', error);
  }
}

/**
 * Step 5: the review verdict (spec §5.2 row 5, §5.5).
 *
 * Records the decision, not the text: the prompt and the reply already travelled with
 * `recordFastCall`, and duplicating them here would store the same bytes twice.
 */
export function recordReview(
  trace: TraceRecorder | null | undefined,
  input: {
    delivery: 'delivered' | 'waiting' | 'undelivered' | 'legacy' | null;
    maxChars: number | null;
    turn: number | null;
    adviceChars: number | null;
    runId?: string | null;
    outcome: 'ok' | 'skipped' | 'failed' | 'timeout';
    reason?: string | null;
  },
): void {
  try {
    const span = trace?.begin('agent_review', 'review', {
      delivery: input.delivery,
      maxChars: input.maxChars,
      turn: input.turn,
      adviceChars: input.adviceChars,
      ...(input.reason ? { reason: input.reason } : {}),
    });
    if (!span) return;
    if (input.runId) span.linkRun(input.runId);
    span.end(
      input.outcome === 'ok' ? 'ok' : input.outcome === 'skipped' ? 'skipped' : 'failed',
      input.reason ?? null,
    );
  } catch (error) {
    report('review', error);
  }
}

/**
 * Step 6: the RSI injection (spec §5.2 row 6, §5.4).
 *
 * The body is `renderInjection()`, whose text is by construction the very string
 * `renderEnvelope()` produced (RV-01) - this is the evidence behind "RSI 如何介入用户任务".
 * The span's `detail_json` carries the budget plan, so a panel row and the activity stream
 * quote one number instead of two.
 */
export function recordInjectionTrace(
  trace: TraceRecorder | null | undefined,
  input: {
    composition: Composition;
    budget: BudgetPlan;
    placement: 'tail' | 'system';
    applied: string | null;
    capabilityPlan?: unknown;
    degraded?: readonly { kind: string; id: string; reason: string }[];
    partial?: boolean;
    /** Display names by entity id: the budget plan keeps ids and units only (AC-5). */
    names?: Readonly<Record<string, string>>;
  },
): number | null {
  try {
    const rendered = renderInjection(input.composition, input.placement);
    const names = input.names ?? {};
    // The ledger stores ids; the panel needs a title too, so the names ride along in the detail.
    const named = <T extends { id: string }>(entries: readonly T[]): T[] =>
      entries.map((entry) => ({ ...entry, ...(names[entry.id] ? { name: names[entry.id] } : {}) }));
    const span = trace?.begin('agent_inject', 'injection', {
      placement: input.placement,
      applied: input.applied,
      units: {
        used: rendered.totalUnits,
        budget: input.budget.units,
        review: input.budget.review ? 1 : 0,
        memory: input.budget.memories.reduce((sum, entry) => sum + entry.units, 0),
        gene: input.budget.genes.reduce((sum, entry) => sum + entry.units, 0),
        guidance: input.budget.guidance.reduce((sum, entry) => sum + entry.units, 0),
        capability: input.budget.capability.reduce((sum, entry) => sum + entry.units, 0),
        skill: input.budget.skill.reduce((sum, entry) => sum + entry.units, 0),
        graph: input.budget.graph.reduce((sum, entry) => sum + entry.units, 0),
      },
      genes: named(input.budget.genes),
      memories: named(input.budget.memories),
      guidance: named(input.budget.guidance),
      skills: {
        ids: input.budget.skill.map((entry) => entry.id),
        forms: input.budget.skill.map((entry) => entry.form),
        names: input.budget.skill.map((entry) => names[entry.id] ?? null),
        units: input.budget.skill.reduce((sum, entry) => sum + entry.units, 0),
      },
      capability: input.capabilityPlan ?? null,
      graph: input.budget.graph,
      degraded: input.degraded ?? input.budget.degraded,
      partial: input.partial === true,
      // Whole-text length, so the panel can say "N characters, M lines" without the body.
      chars: rendered.text === null ? 0 : rendered.text.length,
      segments: rendered.segments.length,
    });
    if (!span || !trace) return span?.seq ?? null;
    if (rendered.text === null) {
      // Nothing was injected: an explicit `skipped` span, never a silent hole (AC-4, AC-11).
      span.end('skipped', 'nothing_to_inject');
      return span.seq;
    }
    trace.attach(span, 'injection', rendered.text, { mime: 'text/plain' });
    span.end('ok');
    return span.seq;
  } catch (error) {
    report('injection', error);
    return null;
  }
}

/** One upstream attempt, as both relay paths describe it. */
export interface UpstreamAttemptInput {
  attempt?: number | null;
  provider: { id: string; name: string } | null;
  status: number | null;
  retryable: boolean;
  failure: string | null;
  credentialId?: string | null;
  egressNodeId?: string | null;
  egressNode?: string | null;
  upstreamModel?: string | null;
  /** The exact bytes this attempt sent (spec §5.2 row 8 `request_rewritten`). */
  payload?: string | null;
  secrets?: TraceSecrets;
}

/**
 * Step 7: the route decision (spec §5.2 row 7).
 *
 * Recorded once per routed request, before the first attempt: strategy, how many candidates
 * existed and how many the attempt ceiling allowed.
 */
export function recordRoutePlan(
  trace: TraceRecorder | null | undefined,
  detail: Record<string, unknown>,
): void {
  try {
    const span = trace?.begin('route', 'route', detail);
    span?.end('ok');
  } catch (error) {
    report('route', error);
  }
}

/**
 * Step 8: one upstream attempt (spec §5.2 row 8).
 *
 * `status` is the upstream's own answer when there was one; `failure` is the sentence the
 * gateway will show (`describeFetchError()` / the pool's message, already redacted upstream).
 * The attempt index aligns the span with `request_logs.attempts`, which is how one log row and
 * N spans stay related without a second row (spec §5.7).
 */
export function recordUpstreamAttempt(
  trace: TraceRecorder | null | undefined,
  input: UpstreamAttemptInput,
): void {
  try {
    const ok = input.status !== null && input.status >= 200 && input.status < 300;
    const span = trace?.begin('upstream', 'attempt', {
      status: input.status,
      retryable: input.retryable,
      upstreamModel: input.upstreamModel ?? null,
      provider: input.provider?.name ?? null,
      egressNode: input.egressNode ?? null,
      ...(input.failure ? { error: { message: input.failure } } : {}),
    });
    if (!span || !trace) return;
    if (input.attempt !== undefined) span.attempt(input.attempt);
    // The answer is attached after this point, and it is the body most likely to echo a key.
    if (input.secrets) trace.addSecrets(input.secrets);
    span.route({
      providerId: input.provider?.id ?? null,
      credentialId: input.credentialId ?? null,
      egressNodeId: input.egressNodeId ?? null,
    });
    if (input.payload) {
      trace.attach(span, 'request_rewritten', input.payload, {
        mime: 'application/json',
        secrets: input.secrets ?? [],
      });
    }
    span.end(ok ? 'ok' : input.status === 401 || input.status === 403 ? 'denied' : 'failed');
  } catch (error) {
    report('upstream', error);
  }
}

/**
 * Step 9: what the model answered, as the gateway parsed it (spec §5.2 row 9, RV-06).
 *
 * `TurnOutcome.textTail` **is** the parsed final text - the raw upstream bytes never leave
 * `tap.ts`, and this layer does not touch its byte path (`clone()` is forbidden, §10). A
 * `complete: false` outcome stores `response_tail` instead of `response`, so the UI can say
 * "the client disconnected and this is how far it got" instead of claiming a full answer.
 */
export function recordResponseOutcome(
  trace: TraceRecorder | null | undefined,
  outcome: TurnOutcome,
): void {
  try {
    const span = trace?.begin('tap', 'observed', {
      status: outcome.status,
      complete: outcome.complete,
      aborted: outcome.aborted,
      stopReason: outcome.stopReason,
      toolCalls: outcome.toolCalls.length,
      tailChars: outcome.textTail.length,
    });
    if (!span || !trace) return;
    if (outcome.textTail.length > 0) {
      trace.attach(span, outcome.complete ? 'response' : 'response_tail', outcome.textTail, {
        mime: 'text/plain',
      });
    }
    span.end(outcome.aborted ? 'aborted' : outcome.complete ? 'ok' : 'truncated');
  } catch (error) {
    report('response', error);
  }
}

/**
 * Attach a parsed outcome to a response the tap already wrapped.
 *
 * `tapResponse()` reports through `onDone`; this is the shape the relay calls from there, so
 * the response evidence and the agent's own bookkeeping travel through one callback.
 */
export function attachResponseEvidence(
  trace: TraceRecorder | null | undefined,
  outcome: TurnOutcome,
): void {
  recordResponseOutcome(trace, outcome);
}

/** Span for the flush itself, so the timeline ends where the writing happens. */
export function recordFlush(trace: TraceRecorder | null | undefined, detail: Record<string, unknown>): TraceSpanHandle | undefined {
  try {
    return trace?.begin('persist', 'flush', detail);
  } catch (error) {
    report('flush', error);
    return undefined;
  }
}

/** One console line per failure kind per minute: a broken collector must not flood the log. */
const reportedAt = new Map<string, number>();

function report(scope: string, error: unknown): void {
  const now = Date.now();
  const last = reportedAt.get(scope) ?? 0;
  if (now - last < 60_000) return;
  reportedAt.set(scope, now);
  console.error(`[trace] ${scope} capture failed:`, error instanceof Error ? error.message : error);
}
