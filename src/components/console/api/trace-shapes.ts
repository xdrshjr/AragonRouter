/**
 * C-TRACE: the console-side shapes of `/api/admin/traces/**` (spec §7).
 *
 * Kept apart from the transport module so a screen imports types, never `fetch`. Every field
 * the drawer renders is declared here; anything optional is optional because the server may
 * legitimately omit it (a request that was never captured, a body that was truncated).
 */

/** How much of one request was captured (spec §5.3). */
export type TraceCaptureMode = 'off' | 'meta' | 'full';

/** The lifecycle of one capture (spec §6.1 RV-14). */
export type TraceCaptureState = 'open' | 'closed' | 'partial' | 'aborted' | 'failed';

/** The six phases a request passes through, plus the two bookkeeping ones. */
export type TraceStage =
  | 'ingress'
  | 'guard'
  | 'agent_plan'
  | 'agent_fast'
  | 'agent_review'
  | 'agent_inject'
  | 'route'
  | 'upstream'
  | 'tap'
  | 'response'
  | 'persist';

/** How one span ended. Distinct from the capture state, on purpose (spec RV-14). */
export type TraceOutcome = 'ok' | 'skipped' | 'failed' | 'truncated' | 'aborted' | 'denied';

/** The roles a stored body can take. */
export type TraceBodyRole =
  | 'request'
  | 'request_rewritten'
  | 'injection'
  | 'response'
  | 'response_tail'
  | 'fast_request'
  | 'fast_response'
  | 'review_prompt'
  | 'review_reply'
  | 'plan_draft';

/** Who made the request, as far as the console may say. */
export interface TraceSubject {
  id: string;
  username: string | null;
  tier: string | null;
}

/** Which client key called; enough to recognise it, never the secret. */
export interface TraceKey {
  id: string;
  name: string | null;
  prefix: string | null;
}

/** One row of the trace list. */
export interface TraceSummary {
  traceId: string;
  requestLogId: string | null;
  createdAt: string;
  completedAt: string | null;
  protocol: string;
  path: string;
  model: string | null;
  routeModel: string | null;
  upstreamModel: string | null;
  stream: boolean;
  status: number | null;
  captureMode: Exclude<TraceCaptureMode, 'off'>;
  captureState: TraceCaptureState;
  spanCount: number;
  agentRunCount: number;
  agentApplied: string | null;
  requestBytes: number;
  responseBytes: number;
  storedBodyBytes: number;
  truncated: boolean;
  redactionHits: number;
  /** Which generation of the redaction rules produced the stored text (spec 9.1). */
  redactionVersion: number;
  expiresAt: string;
  user: TraceSubject | null;
  key: TraceKey | null;
}

/** A body as the detail response mentions it: metadata only, no text. */
export interface TraceBodyMeta {
  role: TraceBodyRole;
  part: number;
  mime: string;
  encoded: boolean;
  bytes: number;
  sha256: string;
  truncated: boolean;
}

/** One span, in the order it happened. */
export interface TraceSpan {
  seq: number;
  stage: TraceStage;
  kind: string;
  label: string;
  outcome: TraceOutcome;
  reason: string | null;
  startedAt: string;
  endedAt: string | null;
  latencyMs: number | null;
  attempt: number | null;
  providerId: string | null;
  credentialId: string | null;
  egressNodeId: string | null;
  runId: string | null;
  detail: Record<string, unknown>;
  bodies: TraceBodyMeta[];
}

/** One injected entity, with the range it occupies in the injected text. */
export interface TraceRsiItem {
  kind: string;
  id: string;
  name: string | null;
  refId: string | null;
  units: number;
  score: number | null;
  form: string | null;
  range: { start: number; end: number } | null;
}

/** The RSI section of the drawer. */
export interface TraceRsi {
  applied: { reflection: number; gene: number; memory: number };
  placement: 'tail' | 'system' | null;
  units: {
    used: number;
    budget: number;
    review: number;
    memory: number;
    gene: number;
    guidance: number;
    capability: number;
    skill: number;
    graph: number;
  };
  items: TraceRsiItem[];
  degraded: { kind: string; id: string; reason: string }[];
}

/** The inspector section: what the reviewing agent was asked and answered. */
export interface TraceInspector {
  review: {
    delivery: string | null;
    maxChars: number | null;
    turn: number | null;
    spans: number[];
    adviceChars: number | null;
  } | null;
  triage: Record<string, unknown> | null;
}

/** One hop of the attempt chain. */
export interface TraceRouteHop {
  attempt: number | null;
  providerId: string | null;
  provider: string | null;
  credentialId: string | null;
  credential: string | null;
  egressNodeId: string | null;
  egressNode: string | null;
  status: number | null;
  retryable: boolean | null;
  stage: string;
  outcome: string;
  latencyMs: number | null;
  error: Record<string, unknown> | null;
}

/** The routing section. */
export interface TraceRouting {
  routeId: string | null;
  routeModel: string | null;
  strategy: string | null;
  attempts: number;
  targetsConsidered: number | null;
  chain: TraceRouteHop[];
}

/** Usage, including the fast-model calls that used to be invisible. */
export interface TraceUsage {
  inputTokens: number | null;
  outputTokens: number | null;
  capabilityUnits: number | null;
  fastCalls: number;
  fastTokens: number;
}

/** The response section: the answer as the gateway parsed it. */
export interface TraceResponse {
  stopReason: string | null;
  complete: boolean | null;
  aborted: boolean | null;
  toolCalls: number;
  tailChars: number;
}

/** One activity row the trace touched. */
export interface TraceRunSummary {
  id: string;
  at: number;
  kind: string;
  status: string;
  reason: string | null;
  fastLabel: string | null;
  inputTokens: number | null;
  outputTokens: number | null;
  latencyMs: number | null;
  delivery: string | null;
  detail: Record<string, unknown>;
}

/** The whole forensics view of one request, minus body text. */
export interface TraceDetail {
  trace: TraceSummary;
  spans: TraceSpan[];
  rsi: TraceRsi;
  inspector: TraceInspector;
  routing: TraceRouting;
  usage: TraceUsage;
  response: TraceResponse;
  agentRuns: TraceRunSummary[];
}

/** One body with its decoded text, from `/bodies`. */
export interface TraceBodyText {
  seq: number;
  part: number;
  role: TraceBodyRole;
  mime: string;
  encoding: string;
  bytes: number;
  sha256: string;
  truncated: boolean;
  redactionHits: number;
  text: string;
}

/** Capture health, from `/api/admin/traces/stats`. */
export interface TraceStats {
  window: string;
  traces: number;
  bodiesBytes: number;
  truncatedTraces: number;
  flushFailures: number;
  oldestAt: string | null;
}

/** The filters the list endpoint accepts (all optional). */
export interface TraceListQuery {
  limit?: number;
  cursor?: string | null;
  userId?: string | null;
  apiKeyId?: string | null;
  model?: string | null;
  status?: number | string | null;
  captureState?: string | null;
  agentApplied?: string | null;
  hasBodies?: boolean;
}
