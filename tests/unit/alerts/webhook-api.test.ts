import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as webhookRoute from '@/app/api/admin/alerts/webhook/route';
import * as testRoute from '@/app/api/admin/alerts/webhook/test/route';
import { resetTestLimiterForTests } from '@/lib/alerts/test-limiter';
import { execute, queryOne } from '@/lib/db';
import { readSetting } from '@/lib/settings';
import { adminHeaders, jsonRequest, prepareTestEnv, readBody, readJson } from '../test-helpers';
import { makePool } from '../provider-credentials/fixtures';

const BASE = 'http://localhost/api/admin/alerts/webhook';
const SECRET = 'whsec-never-show-this-value';
const GOOD = { url: 'https://hooks.example.com/a', secret: SECRET, events: ['pool.low', 'pool.recovered'] };

const asAdmin = (init: Parameters<typeof jsonRequest>[1] = {}) =>
  jsonRequest(BASE, { ...init, headers: { ...adminHeaders(), ...init.headers } });

beforeEach(() => {
  prepareTestEnv();
  resetTestLimiterForTests();
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('GET / PUT / DELETE /api/admin/alerts/webhook', () => {
  it('requires an admin session on every method', async () => {
    for (const [handler, method] of [
      [webhookRoute.GET, 'GET'],
      [webhookRoute.PUT, 'PUT'],
      [webhookRoute.DELETE, 'DELETE'],
      [testRoute.POST, 'POST'],
    ] as const) {
      const response = await handler(jsonRequest(BASE, { method, body: method === 'PUT' ? GOOD : undefined }));
      expect(response.status).toBe(401);
    }
  });

  it('starts unconfigured', async () => {
    const body = await readJson<{ data: unknown }>(await webhookRoute.GET(asAdmin({ method: 'GET' })));
    expect(body.data).toEqual({ url: null, secretSet: false, events: [], lastDelivery: null });
  });

  it('saves, then shows the URL and events but never the secret or its ciphertext', async () => {
    const saved = await webhookRoute.PUT(asAdmin({ method: 'PUT', body: GOOD }));
    expect(saved.status).toBe(200);
    const text = await readBody(await webhookRoute.GET(asAdmin({ method: 'GET' })));
    expect(JSON.parse(text).data).toMatchObject({
      url: GOOD.url,
      secretSet: true,
      events: GOOD.events,
    });
    const stored = readSetting('alerts.webhook.secret_enc') as string;
    expect(stored).not.toContain(SECRET);
    expect(text).not.toContain(SECRET);
    expect(text).not.toContain(stored);
  });

  it('keeps the stored secret when a later save omits it, and clears failure streaks', async () => {
    const pool = makePool({ keyCount: 2 });
    await webhookRoute.PUT(asAdmin({ method: 'PUT', body: GOOD }));
    execute('UPDATE providers SET alert_failures = 3 WHERE id = ?', [pool.provider.id]);
    const before = readSetting('alerts.webhook.secret_enc');
    const again = await webhookRoute.PUT(
      asAdmin({ method: 'PUT', body: { url: 'https://other.example.com/x', events: ['pool.low'] } }),
    );
    expect(again.status).toBe(200);
    expect(readSetting('alerts.webhook.secret_enc')).toBe(before);
    const row = queryOne<{ alert_failures: number }>('SELECT alert_failures FROM providers');
    expect(Number(row?.alert_failures)).toBe(0);
  });

  it.each([
    ['plain http', { ...GOOD, url: 'http://hooks.example.com/' }],
    ['loopback literal', { ...GOOD, url: 'https://127.0.0.1/' }],
    ['metadata literal', { ...GOOD, url: 'https://169.254.169.254/' }],
    ['credentials in url', { ...GOOD, url: 'https://u:p@hooks.example.com/' }],
    ['no events', { ...GOOD, events: [] }],
    ['unknown event', { ...GOOD, events: ['pool.exploded'] }],
    ['short secret', { ...GOOD, secret: 'x' }],
    ['empty secret', { ...GOOD, secret: '' }],
    ['no secret on first save', { url: GOOD.url, events: GOOD.events }],
  ])('rejects %s with 400 invalid_request', async (_name, body) => {
    const response = await webhookRoute.PUT(asAdmin({ method: 'PUT', body }));
    expect(response.status).toBe(400);
    const parsed = await readJson<{ error: { code: string; message: string } }>(response);
    expect(parsed.error.code).toBe('invalid_request');
    expect(JSON.stringify(parsed)).not.toContain('hooks.example.com');
    expect(readSetting('alerts.webhook.url')).toBeNull();
  });

  it('deletes idempotently', async () => {
    await webhookRoute.PUT(asAdmin({ method: 'PUT', body: GOOD }));
    for (let round = 0; round < 2; round += 1) {
      const response = await webhookRoute.DELETE(asAdmin({ method: 'DELETE' }));
      expect(await readJson(response)).toEqual({ data: { cleared: true } });
    }
    expect(readSetting('alerts.webhook.url')).toBeNull();
    expect(readSetting('alerts.webhook.secret_enc')).toBeNull();
  });
});

describe('POST /api/admin/alerts/webhook/test', () => {
  let server: http.Server | null = null;
  afterEach(async () => {
    await new Promise<void>((done) => (server ? server.close(() => done()) : done()));
    server = null;
  });

  it('answers 409 not_configured before anything is saved', async () => {
    const response = await testRoute.POST(asAdmin({ method: 'POST' }));
    expect(response.status).toBe(409);
    expect((await readJson<{ error: { code: string } }>(response)).error.code).toBe('not_configured');
  });

  it('delivers a test event, records it, and limits to three a minute', async () => {
    vi.stubEnv('ALERT_WEBHOOK_ALLOW_PRIVATE', '1');
    let calls = 0;
    server = http.createServer((_request, response) => {
      calls += 1;
      response.writeHead(204).end();
    });
    await new Promise<void>((done) => server?.listen(0, '127.0.0.1', done));
    const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/h`;
    await webhookRoute.PUT(asAdmin({ method: 'PUT', body: { ...GOOD, url } }));

    for (let n = 0; n < 3; n += 1) {
      const response = await testRoute.POST(asAdmin({ method: 'POST' }));
      expect(await readJson(response)).toEqual({ data: { ok: true, status: 204, reason: null } });
    }
    const limited = await testRoute.POST(asAdmin({ method: 'POST' }));
    expect(limited.status).toBe(429);
    expect((await readJson<{ error: { code: string } }>(limited)).error.code).toBe('rate_limited');
    expect(calls).toBe(3);

    const shown = await readBody(await webhookRoute.GET(asAdmin({ method: 'GET' })));
    expect(JSON.parse(shown).data.lastDelivery).toMatchObject({ event: 'test', ok: true, status: 204 });
    expect(shown).not.toContain(SECRET);
  });

  it('reports a refused destination as a failed test, not a server error', async () => {
    vi.stubEnv('ALERT_WEBHOOK_ALLOW_PRIVATE', '1');
    await webhookRoute.PUT(asAdmin({ method: 'PUT', body: { ...GOOD, url: 'http://127.0.0.1:9/h' } }));
    vi.unstubAllEnvs(); // private targets are no longer allowed at delivery time
    const response = await testRoute.POST(asAdmin({ method: 'POST' }));
    const parsed = await readJson<{ data: { ok: boolean; reason: string } }>(response);
    expect(parsed.data.ok).toBe(false);
    expect(['scheme_not_allowed', 'blocked_address']).toContain(parsed.data.reason);
  });
});
