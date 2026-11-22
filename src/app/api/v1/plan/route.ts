import { authorizeClientRequest, clientError, jsonResponse } from '@/lib/api-helpers';
import { buildKeyPlanView } from '@/lib/billing/subscription-view';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * Plan, limits and remaining quota of the calling `ar-` key's owner, so a CLI or an Agent can
 * read its headroom before hitting a 429. Administrators and system keys answer `exempt: true`.
 * Not counted against the plan itself (only the two LLM relay entries are).
 */
export async function GET(request: Request): Promise<Response> {
  const auth = authorizeClientRequest(request);
  if (!auth.ok) return auth.response;
  try {
    return jsonResponse({ data: buildKeyPlanView(auth.apiKey.ownerUserId) });
  } catch (error) {
    console.error('[billing] unable to build the key plan view:', error);
    return clientError('internal error while reading the plan', 500, 'api_error');
  }
}
