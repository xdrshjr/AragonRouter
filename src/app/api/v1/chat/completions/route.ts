import {
  authorizeClientRequest,
  authorizeModelAccess,
  clientError,
  parseJsonBody,
} from '@/lib/api-helpers';
import { readConversationHint } from '@/lib/agent/pipeline';
import { relay } from '@/lib/proxy';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * OpenAI-compatible entry point (C2 / C9).
 * Authenticated with `Authorization: Bearer ar-...` or `x-api-key: ar-...`,
 * proxied to `{baseUrl}/v1/chat/completions`.
 *
 * C-ENFORCE: between body parsing and `relay`, the credential's tier decides whether
 * the named model may be used. A refusal answers 403 and never touches an upstream.
 */
export async function POST(request: Request): Promise<Response> {
  const auth = authorizeClientRequest(request);
  if (!auth.ok) return auth.response;

  const parsed = await parseJsonBody(request);
  if (!parsed.ok) {
    return clientError(
      parsed.message,
      parsed.status,
      parsed.status === 413 ? 'request_too_large' : 'invalid_request_error',
    );
  }

  const access = authorizeModelAccess(request, auth.apiKey, parsed.body);
  if (!access.ok) return access.response;

  try {
    const result = await relay({
      protocol: 'openai',
      request,
      body: parsed.body,
      apiKeyId: auth.apiKey.id,
      ownerUserId: auth.apiKey.ownerUserId,
      conversationHint: readConversationHint(request),
    });
    return result.response;
  } catch (error) {
    console.error('[relay] openai relay failed:', error);
    return clientError('upstream relay failed', 502, 'api_error');
  }
}
