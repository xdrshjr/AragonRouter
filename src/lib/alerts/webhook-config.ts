import { open, seal } from '@/lib/crypto';
import { execute } from '@/lib/db';
import { isWebhookPrivateAllowed } from '@/lib/env';
import { deleteSetting, readSetting, writeSetting } from '@/lib/settings';
import type { AlertWebhookConfig, AlertWebhookEvent, WebhookDelivery } from '@/lib/types';
import { isBlockedAddress } from './ip-guard';

export const WEBHOOK_EVENTS: readonly AlertWebhookEvent[] = [
  'pool.low',
  'pool.depleted',
  'pool.recovered',
  'credential.auto_disabled',
  'agent.breaker_open',
];

export const WEBHOOK_URL_MAX = 2048;
const URL_KEY = 'alerts.webhook.url';
const SECRET_KEY = 'alerts.webhook.secret_enc';
const EVENTS_KEY = 'alerts.webhook.events';
const LAST_KEY = 'alerts.webhook.last_delivery';

/** A webhook setting the admin sent is not acceptable. The message never echoes the URL. */
export class WebhookConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'WebhookConfigError';
  }
}

/** What delivery needs: the destination, the signing secret and the subscribed events. */
export interface StoredWebhook {
  url: string;
  secret: string;
  events: AlertWebhookEvent[];
}

/**
 * Validate and normalise a webhook URL (no DNS: names are resolved, and checked, at the
 * moment of delivery). An IP-literal host is checked here as well as at delivery, because
 * Node never calls `lookup` for one.
 *
 * @throws WebhookConfigError
 */
export function validateWebhookUrl(
  value: unknown,
  allowPrivate: boolean = isWebhookPrivateAllowed(),
): string {
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new WebhookConfigError('url must be a non-empty string');
  }
  const text = value.trim();
  if (text.length > WEBHOOK_URL_MAX) {
    throw new WebhookConfigError(`url must be at most ${WEBHOOK_URL_MAX} characters`);
  }
  let parsed: URL;
  try {
    parsed = new URL(text);
  } catch {
    throw new WebhookConfigError('url is not a valid absolute URL');
  }
  const allowed = allowPrivate ? ['https:', 'http:'] : ['https:'];
  if (!allowed.includes(parsed.protocol)) {
    throw new WebhookConfigError(
      allowPrivate ? 'url must use http or https' : 'url must use https',
    );
  }
  if (parsed.username || parsed.password) {
    throw new WebhookConfigError('url must not contain credentials (user:pass@)');
  }
  assertHostAllowed(parsed.hostname, allowPrivate);
  return parsed.toString();
}

/** Refuse an IP-literal host that points somewhere forbidden; names pass (checked later). */
export function assertHostAllowed(hostname: string, allowPrivate: boolean): void {
  const host = hostname.replace(/^\[|\]$/g, '');
  const isLiteral = /^[0-9.]+$/.test(host) || host.includes(':');
  if (isLiteral && isBlockedAddress(host, { allowPrivate })) {
    throw new WebhookConfigError('url points at an address that webhooks may not reach');
  }
  if (host.length === 0) throw new WebhookConfigError('url has no host');
}

function parseEvents(value: unknown): AlertWebhookEvent[] {
  if (!Array.isArray(value) || value.length === 0) {
    throw new WebhookConfigError('events must be a non-empty array');
  }
  const unique = [...new Set(value)];
  for (const entry of unique) {
    if (!(WEBHOOK_EVENTS as readonly unknown[]).includes(entry)) {
      throw new WebhookConfigError(`events may only contain: ${WEBHOOK_EVENTS.join(', ')}`);
    }
  }
  return unique as AlertWebhookEvent[];
}

function parseSecret(value: unknown): string | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== 'string' || value.trim().length < 8 || value.length > 256) {
    throw new WebhookConfigError('secret must be 8-256 characters; to clear everything use DELETE');
  }
  return value;
}

/** The stored webhook, or `null` when none is configured (or its secret is unreadable). */
export function readWebhook(): StoredWebhook | null {
  const url = readSetting(URL_KEY);
  const sealed = readSetting(SECRET_KEY);
  if (!url || !sealed) return null;
  try {
    const events = (readSetting(EVENTS_KEY) ?? '')
      .split(',')
      .filter((entry): entry is AlertWebhookEvent =>
        (WEBHOOK_EVENTS as readonly string[]).includes(entry),
      );
    return { url, secret: open(sealed), events };
  } catch {
    return null;
  }
}

export function readLastDelivery(): WebhookDelivery | null {
  const raw = readSetting(LAST_KEY);
  if (!raw) return null;
  try {
    return JSON.parse(raw) as WebhookDelivery;
  } catch {
    return null;
  }
}

export function recordLastDelivery(delivery: WebhookDelivery): void {
  writeSetting(LAST_KEY, JSON.stringify(delivery));
}

/** Public view: never the secret, never its ciphertext. */
export function readWebhookPublic(): AlertWebhookConfig {
  const stored = readWebhook();
  return {
    url: stored?.url ?? null,
    secretSet: Boolean(readSetting(SECRET_KEY)),
    events: stored?.events ?? [],
    lastDelivery: readLastDelivery(),
  };
}

/**
 * Save the webhook. `secret` undefined keeps the stored one (an error on the first save).
 * New settings deserve a fresh start, so every provider's and every media upstream's
 * failure streak is cleared.
 *
 * @throws WebhookConfigError
 */
export function saveWebhook(input: Record<string, unknown>): void {
  const url = validateWebhookUrl(input.url);
  const events = parseEvents(input.events);
  const secret = parseSecret(input.secret);
  if (secret === undefined && !readSetting(SECRET_KEY)) {
    throw new WebhookConfigError('secret is required the first time a webhook is saved');
  }
  writeSetting(URL_KEY, url);
  writeSetting(EVENTS_KEY, events.join(','));
  if (secret !== undefined) writeSetting(SECRET_KEY, seal(secret));
  execute('UPDATE providers SET alert_failures = 0');
  execute('UPDATE capability_providers SET alert_failures = 0');
}

export function clearWebhook(): void {
  for (const key of [URL_KEY, SECRET_KEY, EVENTS_KEY, LAST_KEY]) deleteSetting(key);
}
