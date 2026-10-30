import {
  ALERT_WEBHOOK_EVENTS,
  type AlertWebhookConfig,
  type AlertWebhookEvent,
  type WebhookDelivery,
  type WebhookTestResult,
} from '@/components/console/types';
import { protocolShapeError, readOptionalText } from './shapes';
import { adminRequest, unwrapData } from './transport';

/**
 * The alert webhook client. Nothing here ever receives the signing secret back: the
 * server only says whether one is set.
 */

const WEBHOOK_PATH = '/alerts/webhook';

function readDelivery(raw: unknown): WebhookDelivery | null {
  if (raw === null || typeof raw !== 'object') return null;
  const record = raw as Record<string, unknown>;
  const at = readOptionalText(record.at);
  if (at === null) return null;
  return {
    at,
    event: readOptionalText(record.event) ?? 'unknown',
    ok: record.ok === true,
    status: typeof record.status === 'number' ? record.status : null,
    reason: readOptionalText(record.reason),
  };
}

function normalizeConfig(raw: unknown): AlertWebhookConfig {
  if (raw === null || typeof raw !== 'object') throw protocolShapeError('webhook');
  const record = raw as Record<string, unknown>;
  const events = Array.isArray(record.events)
    ? record.events.filter((entry): entry is AlertWebhookEvent =>
        (ALERT_WEBHOOK_EVENTS as readonly unknown[]).includes(entry),
      )
    : [];
  return {
    url: readOptionalText(record.url),
    secretSet: record.secretSet === true,
    events,
    lastDelivery: readDelivery(record.lastDelivery),
  };
}

export async function getWebhook(signal?: AbortSignal): Promise<AlertWebhookConfig> {
  const payload = await adminRequest(WEBHOOK_PATH, { signal });
  return normalizeConfig(unwrapData<unknown>(payload));
}

export interface WebhookInput {
  url: string;
  /** Omit to keep the stored secret. */
  secret?: string;
  events: AlertWebhookEvent[];
}

export async function putWebhook(input: WebhookInput): Promise<AlertWebhookConfig> {
  const payload = await adminRequest(WEBHOOK_PATH, { method: 'PUT', body: input });
  return normalizeConfig(unwrapData<unknown>(payload));
}

export async function deleteWebhook(): Promise<void> {
  await adminRequest(WEBHOOK_PATH, { method: 'DELETE' });
}

export async function testWebhook(): Promise<WebhookTestResult> {
  const payload = await adminRequest(`${WEBHOOK_PATH}/test`, { method: 'POST' });
  const record = (unwrapData<unknown>(payload) ?? {}) as Record<string, unknown>;
  return {
    ok: record.ok === true,
    status: typeof record.status === 'number' ? record.status : null,
    reason: readOptionalText(record.reason),
  };
}
