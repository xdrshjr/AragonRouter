import {
  ALERT_WEBHOOK_EVENTS,
  type AlertWebhookConfig,
  type AlertWebhookEvent,
  type WebhookDelivery,
} from '@/components/console/types';
import { formatRelativeTime } from '@/components/console/format';

export const WEBHOOK_EVENT_LABELS: Readonly<Record<AlertWebhookEvent, string>> = {
  'pool.low': 'A pool is running low',
  'pool.depleted': 'A pool has no usable key left',
  'pool.recovered': 'A pool is healthy again',
  'credential.auto_disabled': 'The patrol switched keys off',
  'agent.breaker_open': 'The Agent fast model was paused',
};

export interface WebhookFormValues {
  url: string;
  /** Write-only: empty means "keep the stored secret". */
  secret: string;
  events: AlertWebhookEvent[];
}

export type WebhookFormErrors = Partial<Record<'url' | 'secret' | 'events', string>>;

export const SECRET_MIN = 8;
const URL_MAX = 2048;

export function formValuesOf(config: AlertWebhookConfig | null): WebhookFormValues {
  return {
    url: config?.url ?? '',
    secret: '',
    events: config && config.events.length > 0 ? config.events : [...ALERT_WEBHOOK_EVENTS],
  };
}

/**
 * Client-side mirror of the server rules, only to save a round trip: the server stays the
 * authority (it also refuses private and metadata addresses, which a form cannot judge).
 */
export function validateWebhookForm(
  values: WebhookFormValues,
  secretSet: boolean,
): WebhookFormErrors {
  const errors: WebhookFormErrors = {};
  const url = values.url.trim();
  if (url.length === 0) errors.url = 'Enter the address that should receive alerts.';
  else if (url.length > URL_MAX) errors.url = `At most ${URL_MAX} characters.`;
  else if (!/^https?:\/\//i.test(url)) errors.url = 'Start with https://.';
  if (!secretSet && values.secret.length === 0) {
    errors.secret = 'Choose a signing secret so the receiver can verify alerts.';
  } else if (values.secret.length > 0 && values.secret.trim().length < SECRET_MIN) {
    errors.secret = `At least ${SECRET_MIN} characters.`;
  }
  if (values.events.length === 0) errors.events = 'Pick at least one event.';
  return errors;
}

export function isFormDirty(values: WebhookFormValues, config: AlertWebhookConfig | null): boolean {
  const saved = formValuesOf(config);
  const sameEvents =
    values.events.length === saved.events.length &&
    values.events.every((event) => saved.events.includes(event));
  return values.url.trim() !== saved.url || values.secret.length > 0 || !sameEvents;
}

/** `Delivered 2 min ago (HTTP 204)` / `Failed 5 min ago: blocked_address`. */
export function describeDelivery(delivery: WebhookDelivery, now: number): string {
  const when = formatRelativeTime(delivery.at, now);
  const what = delivery.event === 'test' ? 'Test alert' : delivery.event;
  if (delivery.ok) {
    const status = delivery.status === null ? '' : ` (HTTP ${delivery.status})`;
    return `${what} delivered ${when}${status}.`;
  }
  const why = delivery.reason ? describeReason(delivery.reason) : 'unknown reason';
  return `${what} failed ${when}: ${why}.`;
}

/** Plain words for the machine reasons the gateway stores. */
export function describeReason(reason: string): string {
  const known: Record<string, string> = {
    timeout: 'the receiver did not answer within 5 seconds',
    blocked_address:
      'the address is not allowed (loopback, private or link-local addresses are refused)',
    scheme_not_allowed: 'only https addresses are allowed',
    invalid_url: 'the address is not valid',
    redirect_not_followed: 'the receiver answered with a redirect, which is not followed',
  };
  if (known[reason]) return known[reason];
  const http = /^http_(\d{3})$/.exec(reason);
  if (http) return `the receiver answered HTTP ${http[1]}`;
  if (reason.startsWith('network_error')) return 'the receiver could not be reached';
  return reason;
}
