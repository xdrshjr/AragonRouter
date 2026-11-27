import { queryAll } from '@/lib/db';
import type { AgentRunDto } from '@/lib/agent/dto';
import { adviceDelivery } from '@/lib/agent/run-feedback';
import type { AgentRun } from '@/lib/agent/runs';
import { toRunDto } from '@/lib/agent/view';
import { decodeBody } from '@/lib/trace/store';
import type { TraceBodyRef, TraceBodyRow, TraceRow, TraceSpanRow } from '@/lib/trace/store';
import type { TraceCaptureState, TraceStage } from '@/lib/trace/limits';

/**
 * C-TRACE: the administrator's read model (spec §7).
 *
 * Two shapes, deliberately: `TraceSummaryDto` for a list row (no bodies, no text), and
 * `TraceDetailDto` for one request (bodies by reference only). A 256 KiB body must never ride
 * along with a list refresh, so the text has its own endpoint (`/bodies`).
 */

/** One row of `/api/admin/traces`. */
export interface TraceSummaryDto {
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
  captureMode: 'meta' | 'full';
  captureState: TraceCaptureState;
  spanCount: number;
  agentRunCount: number;
  agentApplied: string | null;
  requestBytes: number;
  responseBytes: number;
  storedBodyBytes: number;
  truncated: boolean;
  redactionHits: number;
  /** Which generation of the redaction rules produced the stored text (spec §9.1). */
  redactionVersion: number;
  expiresAt: string;
  user: TraceSubjectDto | null;
  key: TraceKeyDto | null;
}

/** Who made the request, as far as the console may say. */
export interface TraceSubjectDto {
  id: string;
  username: string | null;
  tier: string | null;
}

/** Which client key called; the prefix is enough to recognise a key, the secret is gone. */
export interface TraceKeyDto {
  id: string;
  name: string | null;
  prefix: string | null;
}

/** One span, with its bodies as references only. */
export interface TraceSpanDto {
  seq: number;
  stage: TraceStage;
  kind: string;
  label: string;
  outcome: string;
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
  bodies: TraceBodyMetaDto[];
}

export interface TraceBodyMetaDto {
  role: string;
  part: number;
  mime: string;
  /** True when this body row is compressed; the reader endpoint decodes it. */
  encoded: boolean;
  bytes: number;
  sha256: string;
  truncated: boolean;
}

/** The RSI section: what the agent layer injected, item by item (spec §7 `rsi`). */
export interface TraceRsiDto {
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
  /** One row per injected entity; `range` comes from the stored `injection` segments. */
  items: TraceRsiItemDto[];
  /** Entities the budget refused, with the reason, so "dropped" is visible (AC-6). */
  degraded: { kind: string; id: string; reason: string }[];
}

export interface TraceRsiItemDto {
  kind: string;
  id: string;
  name: string | null;
  refId: string | null;
  units: number;
  score: number | null;
  form: string | null;
  range: { start: number; end: number } | null;
}

/** The inspector section: what the reviewing agent was asked and answered (spec §7). */
export interface TraceInspectorDto {
  review: {
    delivery: string | null;
    maxChars: number | null;
    turn: number | null;
    spans: number[];
    adviceChars: number | null;
  } | null;
  triage: Record<string, unknown> | null;
}

/** The routing section: the attempt chain, one entry per upstream call (spec §7). */
export interface TraceRoutingDto {
  routeId: string | null;
  routeModel: string | null;
  strategy: string | null;
  attempts: number;
  targetsConsidered: number | null;
  chain: {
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
  }[];
}

/** Usage numbers this request produced, including the fast-model calls nobody could see before. */
export interface TraceUsageDto {
  inputTokens: number | null;
  outputTokens: number | null;
  capabilityUnits: number | null;
  fastCalls: number;
  fastTokens: number;
}

/** The response section: what the model answered, as the gateway parsed it (spec §5.2 RV-06). */
export interface TraceResponseDto {
  stopReason: string | null;
  complete: boolean | null;
  aborted: boolean | null;
  toolCalls: number;
  tailChars: number;
}

/** Everything one request's forensics page needs, minus the body text itself. */
export interface TraceDetailDto {
  trace: TraceSummaryDto;
  spans: TraceSpanDto[];
  rsi: TraceRsiDto;
  inspector: TraceInspectorDto;
  routing: TraceRoutingDto;
  usage: TraceUsageDto;
  response: TraceResponseDto;
  agentRuns: AgentRunDto[];
}

/** Unparsed `detail_json`; a corrupt value must not break the whole page. */
function parseDetail(raw: string): Record<string, unknown> {
  try {
    const parsed: unknown = JSON.parse(raw);
    return typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

function iso(value: number | null): string | null {
  return value === null ? null : new Date(Number(value)).toISOString();
}

/** A number that may legitimately be absent; never coerced to 0. */
function num(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

/** Names of the accounts and keys behind a page of traces, in two queries, never N+1. */
function subjectsOf(rows: readonly TraceRow[]): {
  users: Map<string, { username: string; tier: string }>;
  keys: Map<string, { name: string; prefix: string }>;
} {
  const userIds = Array.from(new Set(rows.map((row) => row.user_id).filter((id): id is string => !!id)));
  const keyIds = Array.from(new Set(rows.map((row) => row.api_key_id).filter((id): id is string => !!id)));
  const users = new Map<string, { username: string; tier: string }>();
  const keys = new Map<string, { name: string; prefix: string }>();
  if (userIds.length > 0) {
    const marks = userIds.map(() => '?').join(', ');
    for (const row of queryAll<{ id: string; username: string; tier: string }>(
      `SELECT id, username, tier FROM users WHERE id IN (${marks})`,
      userIds,
    )) {
      users.set(row.id, { username: row.username, tier: row.tier });
    }
  }
  if (keyIds.length > 0) {
    const marks = keyIds.map(() => '?').join(', ');
    for (const row of queryAll<{ id: string; name: string; key_prefix: string }>(
      `SELECT id, name, key_prefix FROM api_keys WHERE id IN (${marks})`,
      keyIds,
    )) {
      keys.set(row.id, { name: row.name, prefix: row.key_prefix });
    }
  }
  return { users, keys };
}

/** An entry's display name: `name` first, then the guidance/memory `title`, else nothing. */
function nameFrom(entry: Record<string, unknown>): string | null {
  if (typeof entry.name === 'string') return entry.name;
  if (typeof entry.title === 'string') return entry.title;
  return null;
}

/** One trace row as the list endpoint returns it. */
export function toTraceSummaryDto(
  row: TraceRow,
  directory?: { users: Map<string, { username: string; tier: string }>; keys: Map<string, { name: string; prefix: string }> },
): TraceSummaryDto {
  const user = row.user_id ? directory?.users.get(row.user_id) : undefined;
  const key = row.api_key_id ? directory?.keys.get(row.api_key_id) : undefined;
  return {
    traceId: row.trace_id,
    requestLogId: row.request_log_id,
    createdAt: new Date(Number(row.created_at)).toISOString(),
    completedAt: iso(row.completed_at),
    protocol: row.protocol,
    path: row.path,
    model: row.model,
    routeModel: row.route_model,
    upstreamModel: row.upstream_model,
    stream: Number(row.stream) === 1,
    status: row.status === null ? null : Number(row.status),
    captureMode: row.capture_mode,
    captureState: row.capture_state,
    spanCount: Number(row.span_count),
    agentRunCount: Number(row.agent_run_count),
    agentApplied: row.agent_applied,
    requestBytes: Number(row.request_bytes),
    responseBytes: Number(row.response_bytes),
    storedBodyBytes: Number(row.stored_body_bytes),
    truncated: Number(row.truncated) === 1,
    redactionHits: Number(row.redaction_hits),
    redactionVersion: Number(row.redaction_version),
    expiresAt: new Date(Number(row.expires_at)).toISOString(),
    user: row.user_id
      ? { id: row.user_id, username: user?.username ?? null, tier: user?.tier ?? null }
      : null,
    key: row.api_key_id
      ? { id: row.api_key_id, name: key?.name ?? null, prefix: key?.prefix ?? null }
      : null,
  };
}

/** A whole page of trace rows, resolving the accounts and keys in two queries. */
export function toTraceSummaryPage(rows: readonly TraceRow[]): TraceSummaryDto[] {
  const directory = subjectsOf(rows);
  return rows.map((row) => toTraceSummaryDto(row, directory));
}

function bodyMetaOf(ref: TraceBodyRef): TraceBodyMetaDto {
  return {
    role: ref.role,
    part: Number(ref.part),
    mime: ref.mime,
    encoded: ref.encoding === 'gzip+base64',
    bytes: Number(ref.bytes),
    sha256: ref.sha256,
    truncated: Number(ref.truncated) === 1,
  };
}

/**
 * Group the body references by the span they hang from.
 *
 * `seq` is the join key, so this walks the references once and keys the result by their own
 * `seq` - no lookup back into the array, which is what made the first draft quadratic and
 * wrong for two roles on the same span.
 */
export function groupBodyRefs(refs: readonly TraceBodyRef[]): Map<number, TraceBodyMetaDto[]> {
  const bySeq = new Map<number, TraceBodyMetaDto[]>();
  for (const ref of refs) {
    const seq = Number(ref.seq);
    const list = bySeq.get(seq) ?? [];
    list.push(bodyMetaOf(ref));
    bySeq.set(seq, list);
  }
  return bySeq;
}

/** One span as the detail endpoint returns it. */
export function toTraceSpanDto(row: TraceSpanRow, bodies: TraceBodyMetaDto[]): TraceSpanDto {
  return {
    seq: Number(row.seq),
    stage: row.stage,
    kind: row.kind,
    label: row.label,
    outcome: row.outcome,
    reason: row.reason,
    startedAt: new Date(Number(row.started_at)).toISOString(),
    endedAt: iso(row.ended_at),
    latencyMs: row.latency_ms === null ? null : Number(row.latency_ms),
    attempt: row.attempt === null ? null : Number(row.attempt),
    providerId: row.provider_id,
    credentialId: row.credential_id,
    egressNodeId: row.egress_node_id,
    runId: row.run_id,
    detail: parseDetail(row.detail_json),
    bodies,
  };
}

/**
 * The RSI section, reconstructed from the injection span and the injection body.
 *
 * The span's `detail_json` carries the budget plan (ids, units, forms, scores, degraded) and
 * the body carries the exact text; `ranges` are computed by matching each item id against the
 * `<gene_context>` / `<memory>` blocks in that text, so the panel highlight and the stored text
 * cannot disagree.
 */
export function toTraceRsiDto(spans: readonly TraceSpanRow[], bodies: readonly TraceBodyRow[]): TraceRsiDto {
  const injectionSpan = spans.find((span) => span.stage === 'agent_inject');
  const detail = injectionSpan ? parseDetail(injectionSpan.detail_json) : {};
  const injectionBody = bodies.find((body) => body.role === 'injection');
  const text = injectionBody ? decodeBody(injectionBody.content, injectionBody.encoding) : '';

  const genes = Array.isArray(detail.genes) ? (detail.genes as Record<string, unknown>[]) : [];
  const memories = Array.isArray(detail.memories) ? (detail.memories as Record<string, unknown>[]) : [];
  const skills = detail.skills as Record<string, unknown> | undefined;
  const guidance = Array.isArray(detail.guidance) ? (detail.guidance as Record<string, unknown>[]) : [];
  const capability = detail.capability as Record<string, unknown> | undefined;
  const degraded = Array.isArray(detail.degraded)
    ? (detail.degraded as { id: string; kind: string; reason: string }[])
    : [];

  const items: TraceRsiItemDto[] = [];
  const pushItems = (
    kind: string,
    entries: readonly Record<string, unknown>[],
    nameOf: (entry: Record<string, unknown>) => string | null,
  ): void => {
    for (const entry of entries) {
      const id = String(entry.id ?? '');
      if (id.length === 0) continue;
      items.push({
        kind,
        id,
        name: nameOf(entry),
        refId: id,
        units: num(entry.units) ?? 0,
        score: num(entry.score),
        form: typeof entry.form === 'string' ? entry.form : null,
        range: rangeOf(text, id),
      });
    }
  };
  // The recorder stores `name` on every placed entry. Rows written before it did are read
  // through the same helper, so an old trace shows its title instead of a blank cell (AC-5).
  pushItems('gene', genes, nameFrom);
  pushItems('memory', memories, nameFrom);
  pushItems('guidance', guidance, nameFrom);
  if (skills && Array.isArray(skills.ids)) {
    const forms = Array.isArray(skills.forms) ? (skills.forms as string[]) : [];
    const units = num(skills.units) ?? 0;
    const skillNames = Array.isArray(skills.names) ? (skills.names as unknown[]) : [];
    (skills.ids as string[]).forEach((id, index) => {
      items.push({
        kind: 'skill',
        id,
        name: typeof skillNames[index] === 'string' ? (skillNames[index] as string) : null,
        refId: id,
        units: units / Math.max(1, (skills.ids as string[]).length),
        score: null,
        form: forms[index] ?? null,
        range: rangeOf(text, id),
      });
    });
  }
  if (capability && Array.isArray(capability.ids)) {
    const units = num(capability.units) ?? 0;
    (capability.ids as string[]).forEach((id, index) => {
      items.push({
        kind: 'capability',
        id,
        name: id,
        refId: id,
        units: index === 0 ? units : 0,
        score: null,
        form: typeof capability.mode === 'string' ? capability.mode : null,
        range: null,
      });
    });
  }

  const units = (detail.units as Record<string, unknown> | undefined) ?? {};
  return {
    applied: {
      reflection: num(units.review) ? 1 : 0,
      gene: genes.length,
      memory: memories.length,
    },
    placement: typeof detail.placement === 'string' ? (detail.placement as 'tail' | 'system') : null,
    units: {
      used: num(units.used) ?? num(units.total) ?? 0,
      budget: num(units.budget) ?? 0,
      review: num(units.review) ?? 0,
      memory: num(units.memory) ?? 0,
      gene: num(units.gene) ?? 0,
      guidance: num(units.guidance) ?? 0,
      capability: num(units.capability) ?? 0,
      skill: num(units.skill) ?? 0,
      graph: num(units.graph) ?? 0,
    },
    items,
    degraded: degraded.map((entry) => ({
      kind: String(entry.kind ?? ''),
      id: String(entry.id ?? ''),
      reason: String(entry.reason ?? ''),
    })),
  };
}

/**
 * Locate one entity's text inside the injected envelope.
 *
 * Entities are rendered as `- [<id>] …` (guidance, memory, skill) or `[<id>] …` (gene), so a
 * literal search for the bracketed id is exact. The range runs to the end of that entry's
 * contiguous lines, which is what the eye expects when a list row highlights a block.
 */
function rangeOf(text: string, id: string): { start: number; end: number } | null {
  if (text.length === 0 || id.length === 0) return null;
  const needle = `[${id}]`;
  const start = text.indexOf(needle);
  if (start === -1) return null;
  const lineEnd = text.indexOf('\n', start);
  const after = lineEnd === -1 ? text.length : lineEnd + 1;
  // Continue over indented body lines: a gene's body belongs to the same entry.
  let end = lineEnd === -1 ? text.length : lineEnd;
  let cursor = after;
  while (cursor < text.length && /^\s{2}\S/.test(text.slice(cursor, cursor + 3))) {
    const nextBreak = text.indexOf('\n', cursor);
    end = nextBreak === -1 ? text.length : nextBreak;
    if (nextBreak === -1) break;
    cursor = nextBreak + 1;
  }
  return { start, end };
}

/** The inspector section: reflection decisions and the triage verdict, from the spans. */
export function toTraceInspectorDto(spans: readonly TraceSpanRow[]): TraceInspectorDto {
  const reviewSpans = spans.filter((span) => span.stage === 'agent_review');
  const triageSpan = spans.find((span) => span.stage === 'agent_plan');
  const firstReview = reviewSpans[0];
  const reviewDetail = firstReview ? parseDetail(firstReview.detail_json) : null;
  return {
    review: firstReview
      ? {
          delivery: typeof reviewDetail?.delivery === 'string' ? reviewDetail.delivery : null,
          maxChars: num(reviewDetail?.maxChars),
          turn: num(reviewDetail?.turn),
          spans: reviewSpans.map((span) => Number(span.seq)),
          adviceChars: num(reviewDetail?.adviceChars),
        }
      : null,
    triage: triageSpan ? parseDetail(triageSpan.detail_json) : null,
  };
}

/** Provider and credential display names, resolved in bulk so the chain is readable. */
function chainNames(
  providerIds: readonly string[],
  credentialIds: readonly string[],
): { providers: Map<string, string>; credentials: Map<string, string> } {
  const providers = new Map<string, string>();
  const credentials = new Map<string, string>();
  if (providerIds.length > 0) {
    const marks = providerIds.map(() => '?').join(', ');
    for (const row of queryAll<{ id: string; name: string }>(
      `SELECT id, name FROM providers WHERE id IN (${marks})`,
      [...providerIds],
    )) {
      providers.set(row.id, row.name);
    }
  }
  if (credentialIds.length > 0) {
    const marks = credentialIds.map(() => '?').join(', ');
    for (const row of queryAll<{ id: string; label: string }>(
      `SELECT id, label FROM provider_credentials WHERE id IN (${marks})`,
      [...credentialIds],
    )) {
      credentials.set(row.id, row.label);
    }
  }
  return { providers, credentials };
}

/**
 * The routing section: one entry per upstream attempt.
 *
 * Attempts come from spans rather than from `request_logs` because a routed request writes one
 * log row and N spans (spec §5.7): the log row says "3 attempts", the spans say *which three*.
 */
export function toTraceRoutingDto(row: TraceRow, spans: readonly TraceSpanRow[]): TraceRoutingDto {
  const upstream = spans.filter((span) => span.stage === 'upstream');
  const routeSpan = spans.find((span) => span.stage === 'route');
  const routeDetail = routeSpan ? parseDetail(routeSpan.detail_json) : {};
  const providerIds = Array.from(new Set(upstream.map((span) => span.provider_id).filter((id): id is string => !!id)));
  const credentialIds = Array.from(
    new Set(upstream.map((span) => span.credential_id).filter((id): id is string => !!id)),
  );
  const names = chainNames(providerIds, credentialIds);

  return {
    routeId: null,
    routeModel: row.route_model,
    strategy: typeof routeDetail.strategy === 'string' ? routeDetail.strategy : null,
    attempts: upstream.length,
    targetsConsidered: num(routeDetail.targetsConsidered),
    chain: upstream.map((span) => {
      const detail = parseDetail(span.detail_json);
      return {
        attempt: span.attempt === null ? null : Number(span.attempt),
        providerId: span.provider_id,
        provider: span.provider_id ? (names.providers.get(span.provider_id) ?? null) : null,
        credentialId: span.credential_id,
        credential: span.credential_id ? (names.credentials.get(span.credential_id) ?? null) : null,
        egressNodeId: span.egress_node_id,
        egressNode: typeof detail.egressNode === 'string' ? detail.egressNode : span.egress_node_id,
        status: num(detail.status),
        retryable: typeof detail.retryable === 'boolean' ? detail.retryable : null,
        stage: span.stage,
        outcome: span.outcome,
        latencyMs: span.latency_ms === null ? null : Number(span.latency_ms),
        error:
          typeof detail.error === 'object' && detail.error !== null
            ? (detail.error as Record<string, unknown>)
            : null,
      };
    }),
  };
}

/** Fast-model calls and their tokens: the number nobody could see before this layer. */
export function toTraceUsageDto(row: TraceRow, spans: readonly TraceSpanRow[]): TraceUsageDto {
  const fast = spans.filter((span) => span.stage === 'agent_fast');
  let fastTokens = 0;
  for (const span of fast) {
    const detail = parseDetail(span.detail_json);
    fastTokens += (num(detail.inputTokens) ?? 0) + (num(detail.outputTokens) ?? 0);
  }
  // The token columns live on `request_logs`, which the trace row links to. They used to be
  // hard-coded null, which made the "what did this cost" block permanently empty (spec §7).
  const spent = spendOf(row.request_log_id);
  return {
    inputTokens: spent.inputTokens,
    outputTokens: spent.outputTokens,
    capabilityUnits: spent.capabilityUnits,
    fastCalls: fast.length,
    fastTokens,
  };
}

/** Tokens and quota units of one log row; nulls when the row has already been pruned. */
function spendOf(logId: string | null): {
  inputTokens: number | null;
  outputTokens: number | null;
  capabilityUnits: number | null;
} {
  const empty = { inputTokens: null, outputTokens: null, capabilityUnits: null };
  if (!logId) return empty;
  const row = queryAll<{
    input_tokens: number | null;
    output_tokens: number | null;
    capability_units: number | null;
  }>('SELECT input_tokens, output_tokens, capability_units FROM request_logs WHERE id = ?', [logId])[0];
  const int = (value: number | null | undefined): number | null =>
    value === null || value === undefined ? null : Number(value);
  return {
    inputTokens: int(row?.input_tokens),
    outputTokens: int(row?.output_tokens),
    capabilityUnits: int(row?.capability_units),
  };
}

/** What the model answered, as parsed - never the raw upstream bytes (spec §5.2 RV-06). */
export function toTraceResponseDto(spans: readonly TraceSpanRow[]): TraceResponseDto {
  const tap = spans.find((span) => span.stage === 'tap');
  const detail = tap ? parseDetail(tap.detail_json) : {};
  return {
    stopReason: typeof detail.stopReason === 'string' ? detail.stopReason : null,
    complete: typeof detail.complete === 'boolean' ? detail.complete : null,
    aborted: typeof detail.aborted === 'boolean' ? detail.aborted : null,
    toolCalls: num(detail.toolCalls) ?? 0,
    tailChars: num(detail.tailChars) ?? 0,
  };
}

/**
 * The activity rows one trace touched, rendered for the forensics page.
 *
 * This is `toTraceRunDto`'s job (spec §5.5): the admin activity endpoint keeps its own
 * projection - `toAdminRunDto` strips `advice` on purpose and an existing leak sweep test
 * depends on that - while the forensics page is allowed to show it, because the trace itself
 * already carries the member's own prompt and answer.
 */
export function toTraceRunDto(run: AgentRun): AgentRunDto {
  const base = toRunDto(run, new Map());
  return {
    ...base,
    keyName: null,
    detail: run.detail,
    delivery: run.kind === 'reflection' && run.status === 'advice' ? adviceDelivery(run.detail) : null,
  };
}

/**
 * Assemble the whole forensics view for one request (spec §7 sample response).
 *
 * A pure fold over the pieces the caller already read: the header row, its spans, its bodies
 * and the activity rows it touched. Keeping it here (rather than in the route handler) means
 * the shape of `GET /api/admin/traces/{traceId}` is one testable function, and the console's
 * DTO types stay derived from a single place.
 */
export function toTraceDetailDto(input: {
  trace: TraceSummaryDto;
  spans: TraceSpanDto[];
  rsi: TraceRsiDto;
  inspector: TraceInspectorDto;
  routing: TraceRoutingDto;
  usage: TraceUsageDto;
  response: TraceResponseDto;
  agentRuns: AgentRunDto[];
}): TraceDetailDto {
  return {
    trace: input.trace,
    spans: input.spans,
    rsi: input.rsi,
    inspector: input.inspector,
    routing: input.routing,
    usage: input.usage,
    response: input.response,
    agentRuns: input.agentRuns,
  };
}
