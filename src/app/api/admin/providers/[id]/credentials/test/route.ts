import { fail, ok, parseJsonBody, withAdmin } from '@/lib/api-helpers';
import {
  PROBE_BATCH_IDS_MAX,
  normalizeCredentialIds,
  runProbeBatch,
} from '@/lib/provider-credentials';
import {
  actionContext,
  ensureProvider,
  guardCredentials,
  type CredentialsRouteContext,
} from '../_shared';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * Scripted batch test (the console schedules single tests itself). Body:
 * `{ids: string[] (<= 25), mode: 'sequential' | 'parallel', concurrency?: 1-10}`.
 * Per-credential trouble is reported in its result, never as a request failure.
 */
export async function POST(request: Request, context: CredentialsRouteContext): Promise<Response> {
  return withAdmin(request, async (_request, auth) => {
    const { id } = await context.params;
    const missing = ensureProvider(id);
    if (missing) return missing;
    const parsed = await parseJsonBody(request);
    if (!parsed.ok) return fail(parsed.message, parsed.status);
    return guardCredentials(async () => {
      const ids = normalizeCredentialIds(parsed.body.ids, PROBE_BATCH_IDS_MAX);
      const { mode, concurrency } = parsed.body;
      const actor = actionContext(auth).actor;
      return ok(await runProbeBatch(id, ids, { mode, concurrency, actor }));
    });
  });
}
