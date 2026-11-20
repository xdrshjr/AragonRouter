import { newEventId } from '@/lib/alerts/common';
import { readWebhook } from '@/lib/alerts/webhook-config';
import { deliverWebhook, type WebhookPayload } from '@/lib/alerts/webhook-delivery';
import type { BreakerSnapshot } from '@/lib/agent/fast/breaker';

export const BREAKER_EVENT = 'agent.breaker_open';

/** The webhook text: no upstream names or configuration, only the outcome. */
export function breakerPayload(snapshot: BreakerSnapshot, now: number = Date.now()): WebhookPayload {
  const last = snapshot.lastFailure ?? 'unknown';
  return {
    id: newEventId(),
    event: BREAKER_EVENT,
    createdAt: new Date(now).toISOString(),
    text: `[AragonRouter] Agent fast model breaker opened after ${snapshot.failures} failures (last: ${last}).`,
  };
}

/**
 * Called once per closed -> open transition. Delivery is fire-and-forget and only happens for
 * a webhook that explicitly subscribed to the event, so existing webhooks are unaffected.
 */
export function notifyBreakerOpen(snapshot: BreakerSnapshot): void {
  try {
    const webhook = readWebhook();
    if (!webhook || !webhook.events.includes(BREAKER_EVENT)) return;
    void deliverWebhook(webhook, breakerPayload(snapshot)).catch(() => undefined);
  } catch {
    // an alert must never affect the breaker itself
  }
}
