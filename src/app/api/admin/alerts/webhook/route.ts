import { fail, jsonResponse, ok, parseJsonBody, withAdmin } from '@/lib/api-helpers';
import {
  WebhookConfigError,
  clearWebhook,
  readWebhookPublic,
  saveWebhook,
} from '@/lib/alerts/webhook-config';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function invalid(error: WebhookConfigError): Response {
  return jsonResponse({ error: { code: 'invalid_request', message: error.message } }, 400);
}

/** The alert webhook as the console shows it: never the signing secret or its ciphertext. */
export async function GET(request: Request): Promise<Response> {
  return withAdmin(request, () => ok(readWebhookPublic()));
}

/**
 * Save the webhook: `{url, secret?, events}`. A missing `secret` keeps the stored one;
 * the first save needs one. The URL is checked syntactically here and again, together with
 * the addresses it resolves to, every time a delivery is made.
 */
export async function PUT(request: Request): Promise<Response> {
  return withAdmin(request, async () => {
    const parsed = await parseJsonBody(request);
    if (!parsed.ok) return fail(parsed.message, parsed.status);
    try {
      saveWebhook(parsed.body);
    } catch (error) {
      if (error instanceof WebhookConfigError) return invalid(error);
      throw error;
    }
    return ok(readWebhookPublic());
  });
}

/** Remove the whole configuration. Idempotent. */
export async function DELETE(request: Request): Promise<Response> {
  return withAdmin(request, () => {
    clearWebhook();
    return ok({ cleared: true });
  });
}
