import { adminRequest, unwrapData, unwrapList } from './transport';
import type {
  TraceBodyRole,
  TraceBodyText,
  TraceDetail,
  TraceListQuery,
  TraceStats,
  TraceSummary,
} from './trace-shapes';

/**
 * C-TRACE: the client for `/api/admin/traces/**` (spec §7).
 *
 * Six calls, one per endpoint. Body text has its own call on purpose: a list refresh must not
 * drag stored prompts along with it, and the drawer fetches a body only when a tab needs it.
 */

/** Build the query string for the list endpoint; absent filters add nothing. */
function buildQuery(input: TraceListQuery): string {
  const params = new URLSearchParams();
  if (input.limit !== undefined) params.set('limit', String(input.limit));
  if (input.cursor) params.set('cursor', input.cursor);
  if (input.userId) params.set('userId', input.userId);
  if (input.apiKeyId) params.set('apiKeyId', input.apiKeyId);
  if (input.model) params.set('model', input.model);
  if (input.status !== undefined && input.status !== null && String(input.status) !== '') {
    params.set('status', String(input.status));
  }
  if (input.captureState) params.set('captureState', input.captureState);
  if (input.agentApplied) params.set('agentApplied', input.agentApplied);
  if (input.hasBodies) params.set('hasBodies', '1');
  const query = params.toString();
  return query.length > 0 ? `?${query}` : '';
}

/** One page of the forensic index, newest first. */
export async function listTraces(
  input: TraceListQuery,
  signal?: AbortSignal,
): Promise<{ data: TraceSummary[]; nextCursor: string | null }> {
  const payload = await adminRequest(`/traces${buildQuery(input)}`, { signal });
  return unwrapList<TraceSummary>(payload);
}

/** Everything about one request except the body text. */
export async function getTrace(traceId: string, signal?: AbortSignal): Promise<TraceDetail> {
  const payload = await adminRequest(`/traces/${encodeURIComponent(traceId)}`, { signal });
  return unwrapData<TraceDetail>(payload);
}

/**
 * Fetch stored body text on demand.
 *
 * `seq` narrows to one span and `role` to one kind of evidence; both absent returns every
 * body of the trace, decompressed, which is what "download .json" needs.
 */
export async function getTraceBodies(
  traceId: string,
  filter: { seq?: number | null; role?: TraceBodyRole | null } = {},
  signal?: AbortSignal,
): Promise<TraceBodyText[]> {
  const params = new URLSearchParams();
  if (filter.seq !== undefined && filter.seq !== null) params.set('seq', String(filter.seq));
  if (filter.role) params.set('role', filter.role);
  const query = params.toString();
  const payload = await adminRequest(
    `/traces/${encodeURIComponent(traceId)}/bodies${query.length > 0 ? `?${query}` : ''}`,
    { signal },
  );
  return unwrapData<TraceBodyText[]>(payload);
}

/**
 * Record that an administrator opened the original text (spec §9.3).
 *
 * Fire-and-forget from the caller's point of view: the text is already on screen, so a failed
 * audit write must not take the drawer down - it returns `false` and the UI says so.
 */
export async function revealTraceBody(
  traceId: string,
  input: { role: TraceBodyRole; seq: number | null; reason: string },
): Promise<boolean> {
  try {
    await adminRequest(`/traces/${encodeURIComponent(traceId)}/reveal`, {
      method: 'POST',
      body: input,
    });
    return true;
  } catch {
    return false;
  }
}

/** Erase one trace for compliance; the log row and activity rows stay (AC-14). */
export async function eraseTrace(traceId: string): Promise<void> {
  await adminRequest(`/traces/${encodeURIComponent(traceId)}`, { method: 'DELETE' });
}

/** Capture health: how much evidence exists and whether any flush failed. */
export async function getTraceStats(window = '24h', signal?: AbortSignal): Promise<TraceStats> {
  const payload = await adminRequest(`/traces/stats?window=${encodeURIComponent(window)}`, { signal });
  return unwrapData<TraceStats>(payload);
}

/** The log row -> trace fallback, for a row the list never showed. */
export async function getLogTrace(
  logId: string,
  signal?: AbortSignal,
): Promise<{ traceId: string; logId: string }> {
  const payload = await adminRequest(`/logs/${encodeURIComponent(logId)}/trace`, { signal });
  return unwrapData<{ traceId: string; logId: string }>(payload);
}
