import { jsonResponse, ok, withAdmin } from '@/lib/api-helpers';
import { recordLastDelivery, readWebhook } from '@/lib/alerts/webhook-config';
import { deliverWebhook } from '@/lib/alerts/webhook-delivery';
import { consumeTestSlot } from '@/lib/alerts/test-limiter';
import { randomBytes } from 'node:crypto';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * Send one `test` event to the configured endpoint and report what happened. Limited to
 * three sends a minute per admin so the button cannot be used to hammer a receiver.
 */
export async function POST(request: Request): Promise<Response> {
  return withAdmin(request, async (_request, auth) => {
    const webhook = readWebhook();
    if (!webhook) {
      const body = { error: { code: 'not_configured', message: 'no webhook configured' } };
      return jsonResponse(body, 409);
    }
    if (!consumeTestSlot(auth.user.id)) {
      return jsonResponse(
        { error: { code: 'rate_limited', message: 'at most 3 test sends per minute' } },
        429,
      );
    }
    const now = Date.now();
    const result = await deliverWebhook(webhook, {
      id: `evt_${randomBytes(8).toString('hex')}`,
      event: 'test',
      createdAt: new Date(now).toISOString(),
      text: '[AragonRouter] Test alert: this endpoint is wired up.',
    });
    recordLastDelivery({
      at: new Date(now).toISOString(),
      event: 'test',
      ok: result.ok,
      status: result.status,
      reason: result.reason,
    });
    return ok(result);
  });
}
