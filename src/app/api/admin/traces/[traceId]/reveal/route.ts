import { fail, ok, parseJsonBody, withAdmin } from '@/lib/api-helpers';
import { writeAudit } from '@/lib/agent/audit';
import { isTraceBodyRole, TRACE_BODY_ROLES } from '@/lib/trace/limits';
import { getTraceRecord } from '@/lib/trace/store';
import { isTraceId } from '@/lib/trace/ids';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

interface RouteContext {
  params: Promise<{ traceId: string }>;
}

/** Longest reason an administrator may attach; the audit column is a 500-char field. */
const REASON_MAX = 200;

/**
 * C-TRACE `POST /api/admin/traces/{traceId}/reveal`: audit one "expand the original" action
 * (spec §9.3).
 *
 * The stored text is never modified - this endpoint only records that a human read it, with
 * the role, the span and their own reason. It writes `trace_reveal` rather than reusing
 * `content_reveal`, because that action feeds the member-content "last reveal" reading and
 * mixing the two would corrupt it.
 *
 * Write protection is `withAdmin`'s own (`isUntrustedCookieWrite` / `hasNonJsonCookieBody`);
 * no CSRF token is invented here (spec RV-08).
 */
export async function POST(request: Request, context: RouteContext): Promise<Response> {
  return withAdmin(request, async (incoming, actor) => {
    const { traceId } = await context.params;
    if (!isTraceId(traceId)) return fail('trace_not_found', 404);
    const row = getTraceRecord(traceId);
    if (!row) return fail('trace_not_found', 404);
    // Same rule as the read paths: evidence past `expires_at` is not evidence any more, and an
    // audit row claiming a human read it would be misleading.
    if (Number(row.expires_at) < Date.now()) return fail('trace_expired', 410);

    const parsed = await parseJsonBody(incoming);
    if (!parsed.ok) return fail(parsed.message, parsed.status);
    const { role, seq, reason } = parsed.body;
    if (typeof role !== 'string' || !isTraceBodyRole(role)) {
      return fail(`body role is not one of ${TRACE_BODY_ROLES.join(', ')}`, 400);
    }
    const spanSeq = typeof seq === 'number' && Number.isFinite(seq) ? Math.trunc(seq) : null;
    const note = typeof reason === 'string' ? reason.slice(0, REASON_MAX) : '';

    writeAudit(
      actor.user.id,
      'trace_reveal',
      row.user_id ?? null,
      `trace=${traceId} role=${role} seq=${spanSeq ?? '-'} reason=${note}`,
    );
    return ok({ revealed: true });
  });
}
