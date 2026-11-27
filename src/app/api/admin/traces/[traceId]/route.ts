import { fail, ok, withAdmin } from '@/lib/api-helpers';
import { writeAudit } from '@/lib/agent/audit';
import { getRunsByIds } from '@/lib/agent/runs';
import {
  eraseTrace,
  getTraceRecord,
  listTraceBodyRefs,
  listTraceRunIds,
  listTraceSpans,
  listTraceBodies,
} from '@/lib/trace/store';
import {
  groupBodyRefs,
  toTraceDetailDto,
  toTraceResponseDto,
  toTraceRoutingDto,
  toTraceRsiDto,
  toTraceSummaryPage,
  toTraceSpanDto,
  toTraceUsageDto,
  toTraceRunDto,
  toTraceInspectorDto,
} from '@/lib/trace/view';
import { isTraceId } from '@/lib/trace/ids';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

interface RouteContext {
  params: Promise<{ traceId: string }>;
}

/**
 * C-TRACE `GET /api/admin/traces/{traceId}`: the whole forensic view, minus body text.
 *
 * Bodies are listed by reference (`role`, `part`, `bytes`, `sha256`, `truncated`) and fetched
 * from `/bodies` on demand, so opening a request costs one small query even when the injection
 * was 60 KiB (spec §9.2: "列表与详情接口永不内联正文").
 *
 * Three distinct 404/410 codes, because "gone" and "never existed" are different answers for
 * an administrator chasing a compliance question.
 */
export async function GET(request: Request, context: RouteContext): Promise<Response> {
  return withAdmin(request, async () => {
    const { traceId } = await context.params;
    if (!isTraceId(traceId)) return fail('trace_not_found', 404);
    const row = getTraceRecord(traceId);
    if (!row) return fail('trace_not_found', 404);
    if (Number(row.expires_at) < Date.now()) {
      // Still on disk (the next beat will delete it) but no longer valid evidence.
      return fail('trace_expired', 410);
    }

    const spans = listTraceSpans(traceId);
    const refs = listTraceBodyRefs(traceId);
    const bodies = listTraceBodies(traceId);
    const refsBySeq = groupBodyRefs(refs);
    const runs = getRunsByIds(listTraceRunIds(traceId));

    const detail = toTraceDetailDto({
      // A single row still needs the directory, or the header shows a nameless account.
      trace: toTraceSummaryPage([row])[0]!,
      spans: spans.map((span) => toTraceSpanDto(span, refsBySeq.get(Number(span.seq)) ?? [])),
      rsi: toTraceRsiDto(spans, bodies),
      inspector: toTraceInspectorDto(spans),
      routing: toTraceRoutingDto(row, spans),
      usage: toTraceUsageDto(row, spans),
      response: toTraceResponseDto(spans),
      agentRuns: runs.map(toTraceRunDto),
    });
    return ok(detail);
  });
}

/**
 * C-TRACE `DELETE /api/admin/traces/{traceId}`: erase one trace now (spec §9.4).
 *
 * The compliance path. It removes the three trace rows and nothing else: the `request_logs`
 * row and the `agent_runs` rows survive, because billing and the member's activity stream
 * are not the administrator's to delete through this endpoint (AC-14).
 *
 * Write protection is `withAdmin`'s, not a bespoke token (spec RV-08): an untrusted cookie
 * write is already a 401 there.
 */
export async function DELETE(request: Request, context: RouteContext): Promise<Response> {
  return withAdmin(request, async (incoming, actor) => {
    const { traceId } = await context.params;
    if (!isTraceId(traceId)) return fail('trace_not_found', 404);
    const row = getTraceRecord(traceId);
    if (!row) return fail('trace_not_found', 404);
    const erased = eraseTrace(traceId);
    if (!erased) return fail('trace_not_found', 404);
    // No foreign keys on the audit table on purpose: this row outlives the trace it names.
    writeAudit(
      actor.user.id,
      'trace_erase',
      row.user_id ?? null,
      `trace=${traceId} log=${row.request_log_id ?? '-'} spans=${row.span_count} bodies=${row.stored_body_bytes}B`,
    );
    return ok({ erased: true });
  });
}
