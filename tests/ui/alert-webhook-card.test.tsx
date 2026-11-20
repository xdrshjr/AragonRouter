import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import {
  WEBHOOK_EVENT_LABELS,
  describeDelivery,
  describeReason,
  formValuesOf,
  isFormDirty,
  validateWebhookForm,
} from '@/components/console/alert-webhook-form';
import { getWebhook, putWebhook, testWebhook } from '@/components/console/api';
import { AlertWebhookCard } from '@/components/console/settings/AlertWebhookCard';
import { EVENT_KIND_LABELS, describeActor } from '@/components/console/credential-copy';
import type { AlertWebhookConfig } from '@/components/console/types';

const SRC = fileURLToPath(new URL('../../src/', import.meta.url));
const NOW = Date.parse('2026-10-30T08:00:00.000Z');

const read = (relative: string): string => readFileSync(join(SRC, relative), 'utf8');

const CONFIG: AlertWebhookConfig = {
  url: 'https://hooks.example.com/a',
  secretSet: true,
  events: ['pool.low', 'pool.recovered'],
  lastDelivery: null,
};

describe('validateWebhookForm', () => {
  it('asks for a secret on the first save but not when one is already stored', () => {
    const empty = formValuesOf(null);
    expect(validateWebhookForm({ ...empty, url: 'https://x.example.com' }, false).secret).toMatch(
      /signing secret/i,
    );
    expect(validateWebhookForm({ ...empty, url: 'https://x.example.com' }, true).secret).toBeUndefined();
  });

  it('checks the URL, secret length and events', () => {
    const base = { url: 'https://x.example.com', secret: '', events: ['pool.low' as const] };
    expect(validateWebhookForm(base, true)).toEqual({});
    expect(validateWebhookForm({ ...base, url: '' }, true).url).toBeDefined();
    expect(validateWebhookForm({ ...base, url: 'ftp://x' }, true).url).toBeDefined();
    expect(validateWebhookForm({ ...base, secret: 'short' }, true).secret).toBeDefined();
    expect(validateWebhookForm({ ...base, events: [] }, true).events).toBeDefined();
  });
});

describe('form state helpers', () => {
  it('starts with every event ticked for a fresh webhook', () => {
    expect(formValuesOf(null).events).toHaveLength(5);
    expect(formValuesOf(CONFIG).events).toEqual(CONFIG.events);
  });

  it('is dirty when the URL, the events or a new secret changed, and clean otherwise', () => {
    const saved = formValuesOf(CONFIG);
    expect(isFormDirty(saved, CONFIG)).toBe(false);
    expect(isFormDirty({ ...saved, url: 'https://other.example.com' }, CONFIG)).toBe(true);
    expect(isFormDirty({ ...saved, secret: 'a-new-secret' }, CONFIG)).toBe(true);
    expect(isFormDirty({ ...saved, events: ['pool.low'] }, CONFIG)).toBe(true);
    expect(isFormDirty({ ...saved, events: [...saved.events].reverse() }, CONFIG)).toBe(false);
  });
});

describe('describeDelivery', () => {
  const at = new Date(NOW - 2 * 60_000).toISOString();

  it('words a success and a failure, translating machine reasons', () => {
    expect(describeDelivery({ at, event: 'test', ok: true, status: 204, reason: null }, NOW)).toMatch(
      /Test alert delivered .*\(HTTP 204\)/,
    );
    expect(
      describeDelivery({ at, event: 'pool.low', ok: false, status: null, reason: 'timeout' }, NOW),
    ).toMatch(/pool\.low failed .*did not answer within 5 seconds/);
    expect(describeReason('http_503')).toBe('the receiver answered HTTP 503');
    expect(describeReason('blocked_address')).toMatch(/not allowed/);
    expect(describeReason('network_error:ECONNREFUSED')).toBe('the receiver could not be reached');
  });
});

describe('AlertWebhookCard', () => {
  it('renders its title and a labelled password-less shell before data arrives', () => {
    const html = renderToStaticMarkup(<AlertWebhookCard />);
    expect(html).toContain('Alert webhook');
    expect(html).toContain('Webhook URL');
    expect(html).toContain('type="password"');
    expect(html).toContain('Save webhook');
    // A status region exists from the first paint so later results are announced.
    expect(html).toContain('role="status"');
  });

  it('shows the words next to every event checkbox, not bare boxes', () => {
    // Found in the browser acceptance: the first version rendered four unlabelled boxes
    // (the Checkbox primitive only carries an aria-label, no visible text).
    const html = renderToStaticMarkup(<AlertWebhookCard />);
    for (const label of Object.values(WEBHOOK_EVENT_LABELS)) {
      expect(html).toContain(`<span>${label}</span>`);
    }
  });

  it('never reads, stores or echoes the signing secret', () => {
    const source = read('components/console/settings/AlertWebhookCard.tsx');
    expect(source).not.toMatch(/\bfetch\(/);
    expect(source).not.toMatch(/localStorage|sessionStorage/);
    expect(source).toContain('autoComplete="new-password"');
    expect(source).not.toMatch(/config\??\.secret\b/);
    const client = read('components/console/api/alerts.ts');
    expect(client).not.toMatch(/secret:\s*record\./);
  });

  it('goes through the shared transport only', () => {
    expect(typeof getWebhook).toBe('function');
    expect(typeof putWebhook).toBe('function');
    expect(typeof testWebhook).toBe('function');
    expect(read('components/console/api/alerts.ts')).toContain("from './transport'");
  });
});

describe('timeline vocabulary for alert events', () => {
  it('has words for the pool-level alert events and their actor', () => {
    expect(EVENT_KIND_LABELS.alert_sent).toBe('Alert sent');
    expect(EVENT_KIND_LABELS.alert_failed).toBe('Alert not delivered');
    expect(describeActor('system:alerts')).toBe('the alerting');
  });
});
