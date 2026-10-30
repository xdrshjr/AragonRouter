import { fail, ok, parseJsonBody, withAdmin } from '@/lib/api-helpers';
import { IMPORT_BODY_LIMIT_BYTES, importCredentials } from '@/lib/provider-credentials';
import {
  actionContext,
  ensureProvider,
  guardCredentials,
  type CredentialsRouteContext,
} from '../_shared';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * Import keys, one per line. Body (<= 2 MiB): `{text | keys[], format?: 'keys' | 'key-label',
 * labelPrefix?, enabled?, dryRun?}`. All valid new keys are written in one transaction or none
 * are; the report
 * names line numbers and reasons, never line content. `dryRun` answers 200 and writes
 * nothing (`imported` is then the number that would be added), a real import answers 201.
 */
export async function POST(request: Request, context: CredentialsRouteContext): Promise<Response> {
  return withAdmin(request, async (_request, auth) => {
    const { id } = await context.params;
    const missing = ensureProvider(id);
    if (missing) return missing;
    const parsed = await parseJsonBody(request, IMPORT_BODY_LIMIT_BYTES);
    if (!parsed.ok) return fail(parsed.message, parsed.status);
    return guardCredentials(() => {
      const report = importCredentials(id, parsed.body, Date.now(), actionContext(auth));
      return ok(report, report.dryRun ? 200 : 201);
    });
  });
}
