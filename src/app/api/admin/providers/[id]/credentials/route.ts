import { fail, jsonResponse, ok, parseJsonBody, withAdmin } from '@/lib/api-helpers';
import {
  createCredential,
  listCredentials,
  summarizeCredentials,
} from '@/lib/provider-credentials';
import { ensureProvider, guardCredentials, type CredentialsRouteContext } from './_shared';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * List a provider's credentials, 50 per page by default (`limit` up to 500).
 * Query: `search` (label or mask), `status=all|enabled|disabled|healthy|problem|cooling|
 * attention`, `cursor`. Response: `{data, nextCursor, summary}`; keys are masked.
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
      });
      return jsonResponse({ ...page, summary: summarizeCredentials(id) });
    });
  });
}

/** Add one credential. Body: `{apiKey, label?, enabled?}`. The key is never echoed. */
export async function POST(request: Request, context: CredentialsRouteContext): Promise<Response> {
  return withAdmin(request, async () => {
    const { id } = await context.params;
    const missing = ensureProvider(id);
    if (missing) return missing;
    const parsed = await parseJsonBody(request);
    if (!parsed.ok) return fail(parsed.message, parsed.status);
    return guardCredentials(() => {
      const { apiKey, label, enabled } = parsed.body;
      return ok(createCredential(id, { apiKey, label, enabled }), 201);
    });
  });
}
