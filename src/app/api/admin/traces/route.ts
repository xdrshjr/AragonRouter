import { fail, okList, withAdmin } from '@/lib/api-helpers';
import { TRACE_CAPTURE_STATES, isTraceCaptureState } from '@/lib/trace/limits';
import { listTraces, parseTraceCursor } from '@/lib/trace/store';
import { toTraceSummaryPage } from '@/lib/trace/view';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * C-TRACE `GET /api/admin/traces`: paginated forensic index (spec §7).
 *
 * Filters are all optional and none of them is a search oracle for a non-admin: `withAdmin`
 * answers 401 / 403 before this handler runs, exactly like every other `/api/admin/**` route.
 *
 * The response deliberately carries no body text - only `storedBodyBytes` and the capture
 * state - because a 200-row page must not drag 256 KiB of prompts behind it (spec §9.2).
 */
export async function GET(request: Request): Promise<Response> {
  return withAdmin(request, () => {
    const url = new URL(request.url);
    const cursorParam = url.searchParams.get('cursor');
    if (cursorParam && !parseTraceCursor(cursorParam)) {
      return fail('cursor must have the form <created_at>|<trace_id>', 400);
    }
    const captureState = url.searchParams.get('captureState')?.trim() || null;
    if (captureState !== null && !isTraceCaptureState(captureState)) {
      return fail(`captureState must be one of ${TRACE_CAPTURE_STATES.join(', ')}`, 400);
    }
    const result = listTraces({
      limit: url.searchParams.get('limit'),
      cursor: cursorParam,
      userId: url.searchParams.get('userId'),
      apiKeyId: url.searchParams.get('apiKeyId'),
      model: url.searchParams.get('model'),
      status: url.searchParams.get('status'),
      captureState,
      agentApplied: url.searchParams.get('agentApplied'),
      hasBodies: url.searchParams.get('hasBodies') === '1',
    });
    return okList(toTraceSummaryPage(result.rows), result.nextCursor);
  });
}
