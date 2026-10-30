import { fail, jsonResponse, ok, parseJsonBody, withAdmin } from '@/lib/api-helpers';
import {
  createCredential,
  listCredentials,
  summarizeCredentials,
} from '@/lib/provider-credentials';
import {
  actionContext,
  ensureProvider,
  guardCredentials,
  type CredentialsRouteContext,
} from './_shared';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * List a provider's credentials, 50 per page by default (`limit` up to 500).
 * Query: `search` (label or mask), `status=all|enabled|disabled|healthy|problem|cooling|
 * attention|expiring|expired`, `sort` (priority|label|health|lastUsed|lastChecked|latency|
 * failures|expires|created), `order=asc|desc`, and either `cursor` (priority order) or
 * `offset` (any order, <= 5000). Response: `{data, nextCursor, total, summary}`; keys are
 * masked. Only `sort=priority` ascending pages by cursor; otherwise use `offset`.
 */
export async function GET(request: Request, context: CredentialsRouteContext): Promise<Response> {
  return withAdmin(request, async () => {
    const { id } = await context.params;
    const missing = ensureProvider(id);
    if (missing) return missing;
    return guardCredentials(() => {
      const query = new URL(request.url).searchParams;
      const page = listCredentials(id, {
        search: query.get('search'),
        status: query.get('status'),
        limit: query.get('limit'),
        cursor: query.get('cursor'),
        sort: query.get('sort'),
        order: query.get('order'),
        offset: query.get('offset'),
      });
      return jsonResponse({ ...page, summary: summarizeCredentials(id) });
    });
  });
}

/**
 * Add one credential. Body: `{apiKey, label?, enabled?, note?, expiresAt?, rpmLimit?}`.
 * The key is never echoed.
 */
export async function POST(request: Request, context: CredentialsRouteContext): Promise<Response> {
  return withAdmin(request, async (_request, auth) => {
    const { id } = await context.params;
    const missing = ensureProvider(id);
    if (missing) return missing;
    const parsed = await parseJsonBody(request);
    if (!parsed.ok) return fail(parsed.message, parsed.status);
    return guardCredentials(() => {
      const { apiKey, label, enabled, note, expiresAt, rpmLimit } = parsed.body;
      const input = { apiKey, label, enabled, note, expiresAt, rpmLimit };
      return ok(createCredential(id, input, Date.now(), {}, actionContext(auth)), 201);
    });
  });
}
