import { sha256Hex } from '@/lib/crypto';
import { getModelPolicy } from '@/lib/agent/policy-repo';
import {
  getTraceBodyMaxBytes,
  getTraceCaptureMode,
  getTraceInlineBodyBytes,
  getTraceMaxSpans,
  getTraceRetentionDays,
  getTraceSamplePercent,
  getTraceTotalMaxBytes,
} from '@/lib/env';
import { createTraceId } from '@/lib/trace/ids';
import { registerTrace } from '@/lib/trace/registry';
import { redactBody } from '@/lib/trace/redact';
import type { TraceBodyRecord, TraceRecord, TraceSpanRecord } from '@/lib/trace/store';
import { clipBody, encodeBody, writeTrace } from '@/lib/trace/store';
import {
  TRACE_REDACTION_VERSION,
  isTraceCaptureOverride,
  resolveCaptureMode,
  shouldSample,
  type TraceBodyRole,
  type TraceCaptureMode,
  type TraceCaptureOverride,
  type TraceCaptureState,
  type TraceOutcome,
  type TraceStage,
} from '@/lib/trace/limits';

/**
 * C-TRACE: the per-request evidence collector (spec §5.3).
 *
 * Everything it touches stays in memory until `flush()`. That is not an optimisation, it is
 * the contract: a forensics layer that awaited the disk inside a request would be a
 * forensics layer that changed the thing it measures (spec §10, "TTFB zero increase").
 *
 * Failure policy, in one sentence: **collecting never throws**. `begin()` / `attach()` /
 * `finish()` degrade (drop the entry, mark the trace partial); `flush()` swallows everything
 * and only writes to the error log, because by then the client already has its answer.
 */

/** Input the caller has at the top of `relay()` (spec §5.3 `OpenTraceInput`). */
export interface OpenTraceInput {
  protocol: string;
  path: string;
  model: string | null;
  stream: boolean;
  userId: string | null;
  apiKeyId: string | null;
  conversationKey: string | null;
  /** The client's platform hint: `user-agent`, which is what §5.2 calls the shell. */
  client: string | null;
}

/** A handle on one open span; `end()` is idempotent. */
export interface TraceSpanHandle {
  readonly seq: number;
  /** Close the span. Later calls are no-ops, so an error path may close twice safely. */
  end(outcome: TraceOutcome, reason?: string | null): void;
  /** Extra structured facts (ids, counts, codes). Merged into `detail_json`. */
  detail(fields: Record<string, unknown>): void;
  /** Bind the `agent_runs.id` this span belongs to, for the activity-stream back-link. */
  linkRun(runId: string | null): void;
  /** Which upstream attempt this span covers; `null` for every pre-upstream phase. */
  attempt(index: number | null): void;
  /** Provider / credential / egress node of an upstream attempt. */
  route(ids: { providerId?: string | null; credentialId?: string | null; egressNodeId?: string | null }): void;
}

/** The collector itself (spec §5.3 `TraceRecorder`). */
export interface TraceRecorder {
  readonly traceId: string;
  /** True when bodies are collected; `meta` mode records phases and counts only. */
  readonly capturesBodies: boolean;
  readonly captureMode: Exclude<TraceCaptureMode, 'off'>;
  begin(stage: TraceStage, kind: string, detail?: Record<string, unknown>): TraceSpanHandle;
  /**
   * Attach one body to a span.
   *
   * `secrets` is every credential this request could have touched; redaction happens here,
   * before hashing and before truncation (spec RV-11), so the stored digest is comparable.
   */
  attach(
    span: TraceSpanHandle,
    role: TraceBodyRole,
    text: string,
    options?: { mime?: string; secrets?: readonly (string | null | undefined)[] },
  ): void;
  /**
   * Register credentials this request could have touched, so bodies attached later are scrubbed.
   *
   * The pool keys are discovered mid-request, one per attempt, while the answer is attached at
   * the very end: without this the response body - the evidence an administrator most wants -
   * would be the one body stored without the keys an upstream could echo back (spec §9.1, AC-12).
   */
  addSecrets(secrets: readonly (string | null | undefined)[]): void;
  /** Record the final answer of the request (status, bytes, agent header). */
  finish(outcome: FinishOutcome): void;
  /**
   * Declare that the parsed answer will arrive later, from `tap`'s `onDone`.
   *
   * Needed because the log row is written *before* the tap sees the end of the stream: the
   * relay's `TransformStream.flush()` calls `persistLog()` first, and only then does the tap's
   * reader observe `done` (spec `## 实施过程发现的方案缺陷` D-1). Without this signal the very
   * evidence this layer exists for - what the model answered - would be discarded on every
   * streaming request. `flush()` then parks the write instead of performing it.
   */
  awaitTap(): void;
  /** The tap has finished: release a parked flush. A no-op when nothing was parked. */
  seal(): void;
  /** Write everything to the three tables. Idempotent, and it never throws. */
  flush(requestLogId: string | null): void;
}

export interface FinishOutcome {
  status?: number | null;
  routeModel?: string | null;
  upstreamModel?: string | null;
  /** `x-aragon-agent` (`r1g2m3`); copied onto the trace row so the list needs no join. */
  agentApplied?: string | null;
  turn?: number | null;
  /** Elapsed response bytes as the client received them, when the caller knows. */
  responseBytes?: number;
}

/** One span held in memory until the flush. */
interface PendingSpan {
  seq: number;
  stage: TraceStage;
  kind: string;
  label: string;
  outcome: TraceOutcome;
  reason: string | null;
  startedAt: number;
  endedAt: number | null;
  latencyMs: number | null;
  attempt: number | null;
  providerId: string | null;
  credentialId: string | null;
  egressNodeId: string | null;
  runId: string | null;
  detail: Record<string, unknown>;
  bodyCount: number;
  closed: boolean;
}

/** One body held in memory until the flush. */
interface PendingBody {
  seq: number;
  role: TraceBodyRole;
  text: string;
  mime: string;
  secrets: readonly (string | null | undefined)[];
}

/**
 * The zero-cost recorder used when capture is off, unsampled, or failed to open (spec §5.6).
 *
 * One shared instance: `TRACE_CAPTURE_MODE=off` must allocate nothing per request, which is
 * what AC-16 measures ("the relay behaves exactly as it does today").
 */
const NOOP_SPAN: TraceSpanHandle = {
  seq: 0,
  end: () => undefined,
  detail: () => undefined,
  linkRun: () => undefined,
  attempt: () => undefined,
  route: () => undefined,
};

const NOOP_RECORDER: TraceRecorder = {
  traceId: '',
  capturesBodies: false,
  captureMode: 'meta',
  begin: () => NOOP_SPAN,
  attach: () => undefined,
  addSecrets: () => undefined,
  finish: () => undefined,
  awaitTap: () => undefined,
  seal: () => undefined,
  flush: () => undefined,
};

/** The shared no-op recorder. `openTrace()` returns this for every uncaptured request. */
export function noopTrace(): TraceRecorder {
  return NOOP_RECORDER;
}

/** True when `recorder` is the shared no-op (cheap identity test, no allocation). */
export function isNoopTrace(recorder: TraceRecorder): boolean {
  return recorder === NOOP_RECORDER;
}

/**
 * Create the collector for one request.
 *
 * `mode` is already resolved by the caller (global variable vs per-model override vs sample)
 * so this function has no policy of its own: it either records or returns the no-op.
 */
export function createTraceRecorder(
  traceId: string,
  input: OpenTraceInput,
  mode: Exclude<TraceCaptureMode, 'off'>,
  now: () => number = Date.now,
): TraceRecorder {
  return new BufferedTraceRecorder(traceId, input, mode, now);
}

/**
 * How long a parked flush may wait for `tap`'s `onDone` (spec defect D-1).
 *
 * A stream normally finishes in seconds; this only fires when a client stops reading mid-stream.
 * Late evidence beats lost evidence, which is why the ceiling exists at all instead of dropping
 * the write when the relay returns.
 */
const DEFERRED_FLUSH_CEILING_MS = 30_000;

/** Ceiling of one trace's stored bodies before further `attach()` calls are skipped. */
class BufferedTraceRecorder implements TraceRecorder {
  readonly capturesBodies: boolean;
  private readonly spans: PendingSpan[] = [];
  private readonly bodies: PendingBody[] = [];
  private readonly maxSpans: number;
  private readonly bodyMaxBytes: number;
  private readonly totalMaxBytes: number;
  private readonly inlineBodyBytes: number;
  private nextSeq = 1;
  /** Bytes actually written by the last flush; reported as `storedBodyBytes`. */
  private storedBytes = 0;
  /** Bytes already accepted into the queue, so `attach()` can refuse what will not fit. */
  private queuedBytes = 0;
  private requestBytes = 0;
  private responseBytes = 0;
  private redactionHits = 0;
  private truncated = false;
  private skippedBodies = 0;
  private finished: FinishOutcome = {};
  private closed = false;
  private flushed = false;
  /** Every credential seen on this request, applied to bodies attached after it. */
  private readonly traceSecrets: string[] = [];
  /** True from `awaitTap()` until `seal()`: the parsed answer is still on its way. */
  private awaitingTap = false;
  /** The log row a parked flush will attach to; the log row itself is already written. */
  private parkedLogId: string | null | undefined;
  /** Keeps a client that never reads the stream from stranding the evidence forever. */
  private sealTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(
    readonly traceId: string,
    private readonly input: OpenTraceInput,
    readonly captureMode: Exclude<TraceCaptureMode, 'off'>,
    private readonly now: () => number,
  ) {
    this.capturesBodies = this.captureMode !== 'meta';
    this.maxSpans = getTraceMaxSpans();
    this.bodyMaxBytes = getTraceBodyMaxBytes();
    this.totalMaxBytes = getTraceTotalMaxBytes();
    this.inlineBodyBytes = getTraceInlineBodyBytes();
  }

  begin(stage: TraceStage, kind: string, detail?: Record<string, unknown>): TraceSpanHandle {
    if (this.closed) return NOOP_SPAN;
    if (this.spans.length >= this.maxSpans) {
      // Over the defensive ceiling: record the gap instead of silently dropping the phase.
      this.skippedBodies += 1;
      return NOOP_SPAN;
    }
    const seq = this.nextSeq;
    this.nextSeq += 1;
    const span: PendingSpan = {
      seq,
      stage,
      kind,
      label: kind,
      outcome: 'ok',
      reason: null,
      startedAt: this.now(),
      endedAt: null,
      latencyMs: null,
      attempt: null,
      providerId: null,
      credentialId: null,
      egressNodeId: null,
      runId: null,
      detail: { ...detail },
      bodyCount: 0,
      closed: false,
    };
    this.spans.push(span);
    return this.handleFor(span);
  }

  attach(
    span: TraceSpanHandle,
    role: TraceBodyRole,
    text: string,
    options: { mime?: string; secrets?: readonly (string | null | undefined)[] } = {},
  ): void {
    if (!this.capturesBodies || this.closed || text.length === 0) return;
    const target = this.spanOf(span);
    if (!target) return;
    // Budget is accounted at *attach* time, not at flush time: the design promises that a
    // body which does not fit is reported on its own span as `skipped` / `trace_budget`
    // (spec §5.6). A flush-time check could only drop it silently, because by then the span
    // has already been closed with its caller's verdict.
    const estimate = Math.min(Buffer.byteLength(text, 'utf8'), this.bodyMaxBytes);
    if (this.queuedBytes + estimate > this.totalMaxBytes) {
      target.outcome = 'skipped';
      target.reason = 'trace_budget';
      this.skippedBodies += 1;
      return;
    }
    this.queuedBytes += estimate;
    this.bodies.push({
      seq: target.seq,
      role,
      text,
      mime: options.mime ?? (role === 'response' || role === 'response_tail' ? 'text/plain' : 'application/json'),
      // Caller-supplied secrets plus every credential this request touched so far.
      secrets: [...(options.secrets ?? []), ...this.traceSecrets],
    });
    target.bodyCount += 1;
    if (role === 'request') this.requestBytes = Buffer.byteLength(text, 'utf8');
    if (role === 'response' || role === 'response_tail') this.responseBytes = Buffer.byteLength(text, 'utf8');
  }

  addSecrets(secrets: readonly (string | null | undefined)[]): void {
    for (const secret of secrets) {
      // Short values are not credentials, and redacting them would mangle ordinary prose.
      if (typeof secret === 'string' && secret.length >= 8 && !this.traceSecrets.includes(secret)) {
        this.traceSecrets.push(secret);
      }
    }
  }

  finish(outcome: FinishOutcome): void {
    if (this.closed) return;
    // Deliberately does NOT close the collector. For a streaming request the parsed answer
    // arrives from `tap`'s `onDone` *after* the relay has returned, so closing here would drop
    // exactly the evidence this layer exists to keep (spec R-5 is about late frames writing
    // into a *flushed* trace - that guard belongs to `flush()`).
    this.finished = { ...this.finished, ...outcome };
  }

  awaitTap(): void {
    if (this.flushed || this.closed) return;
    this.awaitingTap = true;
    // Losing the evidence is worse than storing it late, so the ceiling is generous: a normal
    // stream finishes in seconds, and a client that truly never reads must not keep it forever.
    if (this.sealTimer === null) {
      this.sealTimer = setTimeout(() => {
        this.sealTimer = null;
        this.awaitingTap = false;
        this.flush(this.parkedLogId ?? null);
      }, DEFERRED_FLUSH_CEILING_MS);
      // Never hold the process open for a capture.
      this.sealTimer.unref?.();
    }
  }

  seal(): void {
    if (this.sealTimer !== null) {
      clearTimeout(this.sealTimer);
      this.sealTimer = null;
    }
    if (!this.awaitingTap) return;
    this.awaitingTap = false;
    this.flush(this.parkedLogId ?? null);
  }

  flush(requestLogId: string | null): void {
    if (this.flushed) return;
    if (this.awaitingTap) {
      // Park the write: the log row is already on disk (spec §5.7 / R-11), and the response
      // evidence has not arrived yet. `seal()` - or the ceiling - performs the flush.
      this.parkedLogId = requestLogId;
      return;
    }
    this.flushed = true;
    // From here on the trace is immutable: a frame that arrives after the rows are written is
    // silently discarded instead of producing a half-updated trace.
    this.closed = true;
    try {
      const { record, spans, bodies } = this.snapshot(requestLogId);
      writeTrace(record, spans, bodies);
    } catch (error) {
      // Evidence is lost, the request and its log row are not (spec §5.7 / R-11). Counted, so
      // the stats endpoint reports lost evidence instead of the trace merely not existing.
      flushFailureCount += 1;
      console.error('[trace] flush failed:', error instanceof Error ? error.message : error);
    }
  }

  /** Close every span still open, then turn the buffers into rows. */
  private snapshot(requestLogId: string | null): {
    record: TraceRecord;
    spans: TraceSpanRecord[];
    bodies: TraceBodyRecord[];
  } {
    const completedAt = this.now();
    for (const span of this.spans) {
      if (span.closed) continue;
      this.close(span, 'ok', null, completedAt);
    }
    const bodies = this.renderBodies();
    const state = captureStateOf(this.spans, this.truncated);
    return {
      record: {
        traceId: this.traceId,
        requestLogId,
        createdAt: this.spans[0]?.startedAt ?? completedAt,
        completedAt,
        userId: this.input.userId,
        apiKeyId: this.input.apiKeyId,
        protocol: this.input.protocol,
        path: this.input.path,
        model: this.input.model,
        routeModel: this.finished.routeModel ?? null,
        upstreamModel: this.finished.upstreamModel ?? null,
        stream: this.input.stream,
        status: this.finished.status ?? null,
        captureMode: this.captureMode,
        captureState: state,
        spanCount: this.spans.length,
        agentRunCount: new Set(this.spans.map((span) => span.runId).filter(Boolean)).size,
        agentApplied: this.finished.agentApplied ?? null,
        requestBytes: this.requestBytes,
        responseBytes: this.responseBytes,
        storedBodyBytes: this.storedBytes,
        truncated: this.truncated,
        redactionHits: this.redactionHits,
        redactionVersion: TRACE_REDACTION_VERSION,
        conversationKey: this.input.conversationKey,
        turn: this.finished.turn ?? null,
        expiresAt: completedAt + getTraceRetentionDays() * 86_400_000,
      },
      spans: this.spans.map((span) => ({
        seq: span.seq,
        stage: span.stage,
        kind: span.kind,
        label: span.label,
        // A skipped span never leaves a hole in the timeline: the reason travels with it.
        outcome: span.outcome,
        reason: span.reason,
        startedAt: span.startedAt,
        endedAt: span.endedAt,
        latencyMs: span.latencyMs,
        attempt: span.attempt,
        providerId: span.providerId,
        credentialId: span.credentialId,
        egressNodeId: span.egressNodeId,
        runId: span.runId,
        detail: span.detail,
        bodyCount: span.bodyCount,
      })),
      bodies,
    };
  }

  /** Redact, hash, truncate, then encode each queued body in queue order. */
  private renderBodies(): TraceBodyRecord[] {
    const out: TraceBodyRecord[] = [];
    const createdAt = this.now();
    for (const pending of this.bodies) {
      // `attach()` already reserved this body's bytes, so `budgetLeft` only ever shrinks the
      // *last* body to the remaining budget - the queue is never re-filtered here, which is
      // what would turn an accounted gap back into a silent one.
      const budgetLeft = Math.max(0, this.totalMaxBytes - this.storedBytes);
      const redacted = redactBody(pending.text, pending.secrets);
      this.redactionHits += redacted.hits;
      // Digest and byte count describe the redacted *full* text; the row may hold less.
      const digest = sha256Hex(redacted.text);
      const fullBytes = Buffer.byteLength(redacted.text, 'utf8');
      const limit = Math.min(this.bodyMaxBytes, budgetLeft);
      const clipped = clipBody(redacted.text, limit);
      if (clipped.truncated) this.truncated = true;
      // One row, one body: `clipBody()` already bounds it to `TRACE_BODY_MAX_BYTES`, so
      // there is nothing left to split. Splitting used to store only part 0 while still
      // claiming a fragment chain, which lost every byte past the first 32 KiB.
      const encoded = encodeBody(clipped.content, this.inlineBodyBytes);
      out.push({
        seq: pending.seq,
        part: 0,
        role: pending.role,
        mime: pending.mime,
        encoding: encoded.encoding,
        bytes: fullBytes,
        sha256: digest,
        // `truncated` describes `content`; `bytes` / `sha256` describe the redacted full text.
        truncated: clipped.truncated,
        redactionHits: redacted.hits,
        content: encoded.content,
        createdAt,
      });
      // What actually occupies the column, base64 and gzip included: `stored_body_bytes` is
      // the number the capacity estimate and the stats endpoint quote.
      this.storedBytes += Buffer.byteLength(encoded.content, 'utf8');
    }
    return out;
  }

  private spanOf(handle: TraceSpanHandle): PendingSpan | null {
    if (!handle || handle.seq <= 0) return null;
    return this.spans.find((span) => span.seq === handle.seq) ?? null;
  }

  /** Build the public handle of one span, closing over the mutable record behind it. */
  private handleFor(span: PendingSpan): TraceSpanHandle {
    const close = (outcome: TraceOutcome, reason?: string | null): void => {
      // Only a completed flush freezes the trace (spec §5.3: immutable after flush).
      if (this.flushed) return;
      this.close(span, outcome, reason ?? null, this.now());
    };
    return {
      seq: span.seq,
      end: close,
      detail: (fields) => {
        Object.assign(span.detail, fields);
      },
      linkRun: (runId) => {
        span.runId = runId;
      },
      attempt: (index) => {
        span.attempt = index;
      },
      route: (ids) => {
        if (ids.providerId !== undefined) span.providerId = ids.providerId;
        if (ids.credentialId !== undefined) span.credentialId = ids.credentialId;
        if (ids.egressNodeId !== undefined) span.egressNodeId = ids.egressNodeId;
      },
    };
  }

  private close(span: PendingSpan, outcome: TraceOutcome, reason: string | null, at: number): void {
    if (span.closed) return;
    span.closed = true;
    // A gap already recorded by `attach()` (the trace budget ran out) outranks the span's own
    // verdict: the caller's `end('ok')` must not turn "this body was not stored" into "all
    // good". Only that marker is sticky; anything else still follows the caller.
    if (span.reason === 'trace_budget') {
      span.outcome = 'skipped';
    } else {
      span.outcome = outcome;
      if (reason) span.reason = reason;
    }
    span.endedAt = at;
    span.latencyMs = Math.max(0, at - span.startedAt);
  }
}

/**
 * Derive the trace lifecycle from what the spans saw (spec §6.1 RV-14).
 *
 * One-way and ordered: a flush failure outranks an abort, an abort outranks a gap, and a
 * complete capture with no gap and no abort is `closed`. Spans never write this column.
 */
export function captureStateOf(
  spans: readonly { outcome: TraceOutcome }[],
  truncated: boolean,
  flushFailed = false,
): TraceCaptureState {
  // The evidence this state describes is not on disk, so nothing else can outrank it.
  if (flushFailed) return 'failed';
  if (spans.some((span) => span.outcome === 'aborted')) return 'aborted';
  // `denied` (401/403 from an upstream) means the attempt carried no answer at all: the
  // trace has a hole in it and must not present itself as a complete capture.
  const gap = spans.some(
    (span) =>
      span.outcome === 'skipped' ||
      span.outcome === 'truncated' ||
      span.outcome === 'denied',
  );
  return truncated || gap ? 'partial' : 'closed';
}

/**
 * Flushes that threw in this process.
 *
 * Process-local and monotonic: a failed write leaves no row to count, and the stats
 * endpoint is the one place an operator can learn that evidence is being lost (§5.6).
 */
let flushFailureCount = 0;

/** How many flushes failed in this process. */
export function readTraceFlushFailures(): number {
  return flushFailureCount;
}

/** Test hook: forget the failure count between cases. */
export function resetTraceFlushFailuresForTests(): void {
  flushFailureCount = 0;
}

/**
 * Decide whether this request is captured, and by which recorder (spec §5.3).
 *
 * The decision order is fixed: the global `TRACE_CAPTURE_MODE`, then the per-model override on
 * `agent_model_policies.trace_capture`, then the sample percentage. Two properties matter and
 * are the reason this lives here rather than in `relay()`:
 *
 *  - `off` allocates **nothing**: the shared no-op singleton comes back before a trace id is
 *    generated or a map entry is created, which is what AC-16 measures;
 *  - the sample decision reads the trace id, so it is uniform over time and reproducible for
 *    one request (spec RV-10 - a millisecond timestamp is neither).
 *
 * Never throws: an unexpected failure degrades to "not captured", because a forensics layer
 * that can fail a request is worse than no forensics layer.
 */
export function openTrace(input: OpenTraceInput, now: () => number = Date.now): TraceRecorder {
  try {
    const global = getTraceCaptureMode();
    if (global === 'off') return noopTrace();
    const mode = resolveCaptureMode(captureOverrideFor(input.model), global);
    if (mode === 'off') return noopTrace();
    const percent = getTraceSamplePercent();
    // The id is minted only once the request is known to be captured: `shouldSample()` needs
    // it, and an unsampled request must not pay for a CSPRNG draw per call.
    const traceId = createTraceId();
    if (!shouldSample(traceId, percent)) return noopTrace();
    const recorder = createTraceRecorder(traceId, input, mode, now);
    registerTrace(recorder);
    return recorder;
  } catch (error) {
    console.error('[trace] unable to open a trace:', error instanceof Error ? error.message : error);
    return noopTrace();
  }
}

/**
 * The per-model capture override, or `null` when there is none.
 *
 * A read failure answers `null` (inherit the global mode): a missing policy row is the normal
 * case, and a broken read must not silently disable evidence collection for the hot models.
 */
function captureOverrideFor(model: string | null): TraceCaptureOverride | null {
  if (!model) return null;
  try {
    const policy = getModelPolicy(model) as { traceCapture?: string | null } | null;
    const value = policy?.traceCapture ?? null;
    return value && isTraceCaptureOverride(value) ? value : null;
  } catch (error) {
    console.error('[trace] unable to read the capture override:', error instanceof Error ? error.message : error);
    return null;
  }
}
