import { fail, ok, withAdmin } from '@/lib/api-helpers';
import { isTraceBodyRole, TRACE_BODY_ROLES } from '@/lib/trace/limits';
import { decodeBody, getTraceRecord, listTraceBodies } from '@/lib/trace/store';
import { isTraceId } from '@/lib/trace/ids';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

interface RouteContext {
  params: Promise<{ traceId: string }>;
}

/**
 * C-TRACE `GET /api/admin/traces/{traceId}/bodies`: read body text on demand (spec §7).
 *
 * Separate from the detail endpoint on purpose. The detail response lists what bodies exist
 * (`role`, `part`, `bytes`, `sha256`); this one returns the text, so a list refresh never
 * pulls a stored prompt, and the UI can fetch one body when the administrator actually opens
 * that tab.
 *
 * Query: `seq` (one span), `role` (one kind of evidence), `part` (one fragment). Omitted,
 * the endpoint returns every body of the trace, decompressed, which is what the "download
 * .json" action needs.
 */
export async function GET(request: Request, context: RouteContext): Promise<Response> {
  return withAdmin(request, async () => {
    const { traceId } = await context.params;
    if (!isTraceId(traceId)) return fail('trace_not_found', 404);
    const row = getTraceRecord(traceId);
    if (!row) return fail('trace_not_found', 404);
    if (Number(row.expires_at) < Date.now()) return fail('trace_expired', 410);

    const url = new URL(request.url);
    const roleParam = url.searchParams.get('role')?.trim() || null;
    if (roleParam !== null && !isTraceBodyRole(roleParam)) {
      return fail(`body role is not one of ${TRACE_BODY_ROLES.join(', ')}`, 400);
    }
    const seqParam = url.searchParams.get('seq');
    let seq: number | null = null;
    if (seqParam !== null && seqParam.trim() !== '') {
      const parsed = Number.parseInt(seqParam, 10);
      // A malformed `seq` is a client bug, not "give me everything": say so instead of guessing.
      if (!Number.isFinite(parsed)) return fail('seq must be an integer', 400);
      seq = parsed;
    }
    const partParam = url.searchParams.get('part');
    if (partParam !== null && partParam.trim() !== '' && !Number.isFinite(Number.parseInt(partParam, 10))) {
      // `seq` already refuses a malformed value; `part` silently meaning "all parts" would be a trap.
      return fail('part must be an integer', 400);
    }
    const part = partParam === null || partParam.trim() === '' ? null : Number.parseInt(partParam, 10);

    const bodies = listTraceBodies(traceId, { seq, role: roleParam })
      .filter((body) => part === null || Number(body.part) === part)
      .map((body) => ({
        seq: Number(body.seq),
        part: Number(body.part),
        role: body.role,
        mime: body.mime,
        encoding: body.encoding,
        // `bytes` and `sha256` describe the redacted *full* text (spec RV-11), so a truncated
        // row still says how much evidence existed.
        bytes: Number(body.bytes),
        sha256: body.sha256,
        truncated: Number(body.truncated) === 1,
        redactionHits: Number(body.redaction_hits),
        text: decodeBody(body.content, body.encoding),
      }));
    // The array IS the payload: `ok()` already wraps it in the `{data}` envelope, and nesting
    // a second `data` key here would make every reader unwrap twice.
    return ok(bodies);
  });
}
