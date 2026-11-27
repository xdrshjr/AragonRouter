import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import * as keysRoute from '@/app/api/admin/keys/route';
import * as providersRoute from '@/app/api/admin/providers/route';
import * as sessionRoute from '@/app/api/admin/session/route';
import * as messagesRoute from '@/app/api/v1/messages/route';
import { queryAll, resetDbForTests } from '@/lib/db';
import { resetLoginThrottle } from '@/lib/login-throttle';
import { resetTraceRegistryForTests } from '@/lib/trace/registry';
import { readStubState, startStubUpstream, type StubHandle } from './stub-harness';

/**
 * AC-16..AC-19 + AC-21 over a real relay (spec §12.1 `trace-linkage.test.ts`).
 *
 * The v2 review's biggest correction (RV-03) was that the flush point must be `persistLog()`,
 * not `proxy.ts`'s stream `finalize()`: the routed path and the non-streaming path never pass
 * through that finalize, so hanging the flush there would have left the majority of real
 * traffic without evidence. This suite therefore exercises **both** halves - a buffered call
 * and a streaming one - and asserts the log row and the trace agree.
 *
 * The last case pins the `off` switch: with capture disabled the relay must behave exactly as
 * it did before the feature existed, and `request_logs.trace_id` must stay NULL.
 */

const BASE = 'http://localhost';
const ADMIN_PASSWORD = 'integration-admin-password';
const UPSTREAM_KEY = 'stub-trace-linkage-upstream-credential';

let stub: StubHandle;
let adminCookie = '';
let clientKey = '';

function request(
  path: string,
  init: { method?: string; body?: unknown; headers?: Record<string, string> } = {},
): Request {
  const headers: Record<string, string> = { ...(init.headers ?? {}) };
  let body: string | undefined;
  if (init.body !== undefined) {
    headers['content-type'] = 'application/json';
    body = JSON.stringify(init.body);
  }
  return new Request(`${BASE}${path}`, { method: init.method ?? 'POST', headers, body });
}

const admin = (path: string, init: { method?: string; body?: unknown } = {}): Request =>
  request(path, { ...init, headers: { cookie: adminCookie } });

async function json<T>(response: Response): Promise<T> {
  return JSON.parse(await response.text()) as T;
}

/** One Anthropic-protocol call, buffered or streaming. */
function sendChat(stream: boolean): Promise<Response> {
  return messagesRoute.POST(
    request('/api/v1/messages', {
      headers: { 'x-api-key': clientKey },
      body: {
        model: 'stub-anthropic-model',
        max_tokens: 16,
        stream,
        messages: [{ role: 'user', content: 'trace linkage ping' }],
      },
    }),
  );
}

/** The newest log row's trace id, or `null` when it was not captured. */
function newestTraceId(): string | null {
  const row = queryAll<{ trace_id: string | null }>(
    'SELECT trace_id FROM request_logs ORDER BY created_at DESC, id DESC LIMIT 1',
  )[0];
  return row?.trace_id ?? null;
}

/** Span stages of one trace, in order, as SQL sees them. */
function stagesOf(traceId: string): string[] {
  return queryAll<{ stage: string }>(
    'SELECT stage FROM request_trace_spans WHERE trace_id = ? ORDER BY seq ASC',
    [traceId],
  ).map((row) => row.stage);
}

describe('relay -> trace linkage (offline end-to-end)', () => {
  beforeAll(async () => {
    process.env.ENCRYPTION_KEY = '0123456789abcdef'.repeat(4);
    process.env.SESSION_SECRET = 'integration-session-secret-0123456789abcdef';
    process.env.ADMIN_PASSWORD = ADMIN_PASSWORD;
    process.env.DATABASE_PATH = ':memory:';
    delete process.env.COOKIE_SECURE;
    // Capture is on for every case below except the explicit `off` one.
    delete process.env.TRACE_CAPTURE_MODE;
    delete process.env.TRACE_SAMPLE_PERCENT;
    resetDbForTests();
    resetTraceRegistryForTests();
    resetLoginThrottle();
    stub = await startStubUpstream(20_000);

    const login = await sessionRoute.POST(
      request('/api/admin/session', { body: { password: ADMIN_PASSWORD } }),
    );
    adminCookie = String(login.headers.get('set-cookie')?.split(';')[0]);

    const provider = await providersRoute.POST(
      admin('/api/admin/providers', {
        body: {
          name: 'trace-linkage',
          protocol: 'anthropic',
          baseUrl: stub.baseUrl,
          apiKeys: [UPSTREAM_KEY],
        },
      }),
    );
    expect(provider.status).toBe(200);

    const key = await keysRoute.POST(admin('/api/admin/keys', { body: { name: 'trace-client' } }));
    clientKey = (await json<{ data: { key: string } }>(key)).data.key;
  }, 30_000);

  afterAll(async () => {
    await stub?.stop();
  });

  it('captures a buffered call: one log row, one trace, the request body and the answer', async () => {
    const before = (await readStubState(stub.baseUrl)).count;
    const response = await sendChat(false);
    expect(response.status).toBe(200);
    await response.text();
    // The relay really did call upstream: this is not a stubbed-out shortcut.
    expect((await readStubState(stub.baseUrl)).count).toBe(before + 1);

    const traceId = newestTraceId();
    expect(traceId).toMatch(/^[0-9a-f]{32}$/);

    const stages = stagesOf(traceId!);
    // The non-streaming path is exactly the one the v1 design would have left untraced.
    expect(stages).toContain('ingress');
    expect(stages).toContain('upstream');

    const bodies = queryAll<{ role: string }>(
      'SELECT role FROM request_trace_bodies WHERE trace_id = ? ORDER BY seq ASC',
      [traceId],
    ).map((row) => row.role);
    // The request evidence is the one body guaranteed on every captured request; injection
    // only exists when the agent layer had something to say (covered by `inject-render.test.ts`).
    expect(bodies).toContain('request');

    const header = queryAll<{
      request_log_id: string | null;
      capture_state: string;
      capture_mode: string;
      agent_applied: string | null;
    }>('SELECT request_log_id, capture_state, capture_mode, agent_applied FROM request_traces WHERE trace_id = ?', [
      traceId,
    ])[0];
    // The trace is linked back to the log row it belongs to, and it closed cleanly.
    expect(header?.request_log_id).toBeTruthy();
    expect(header?.capture_state).not.toBe('open');
    expect(header?.capture_mode).toBe('full');
  });

  it('captures a streaming call too, and stores the parsed answer', async () => {
    const response = await sendChat(true);
    expect(response.status).toBe(200);
    await response.text();

    const traceId = newestTraceId();
    expect(traceId).toMatch(/^[0-9a-f]{32}$/);
    const stages = stagesOf(traceId!);
    expect(stages).toContain('ingress');
    expect(stages).toContain('upstream');

    // A streamed answer lands as `response` (complete) or `response_tail` (client left early);
    // either is the parsed text, never the raw upstream bytes (spec RV-06).
    const roles = queryAll<{ role: string }>(
      "SELECT role FROM request_trace_bodies WHERE trace_id = ? AND role IN ('response','response_tail')",
      [traceId],
    ).map((row) => row.role);
    expect(roles.length).toBeGreaterThan(0);
  });

  it('writes exactly one log row per request, so usage totals cannot double (AC-19)', async () => {
    const before = queryAll<{ n: number }>('SELECT COUNT(*) AS n FROM request_logs')[0]!.n;
    const response = await sendChat(false);
    await response.text();
    const after = queryAll<{ n: number }>('SELECT COUNT(*) AS n FROM request_logs')[0]!.n;
    expect(Number(after)).toBe(Number(before) + 1);

    // And the trace for that row is exactly one too: spans never create rows in request_logs.
    const traceId = newestTraceId();
    const traces = queryAll<{ n: number }>(
      'SELECT COUNT(*) AS n FROM request_traces WHERE request_log_id = (SELECT id FROM request_logs ORDER BY created_at DESC, id DESC LIMIT 1)',
    )[0]!.n;
    expect(Number(traces)).toBe(1);
    expect(traceId).toMatch(/^[0-9a-f]{32}$/);
  });

  it('leaves trace_id NULL and behaves identically when capture is off (AC-16)', async () => {
    process.env.TRACE_CAPTURE_MODE = 'off';
    try {
      const before = (await readStubState(stub.baseUrl)).count;
      const response = await sendChat(false);
      expect(response.status).toBe(200);
      const payload = (await json<{ content: unknown }>(response)) as { content: unknown };
      // The client still gets a normal Anthropic answer.
      expect(payload.content).toBeDefined();
      // One upstream call, exactly as before the feature existed.
      expect((await readStubState(stub.baseUrl)).count).toBe(before + 1);
      // And no evidence was collected, nor was a trace id minted.
      expect(newestTraceId()).toBeNull();
    } finally {
      delete process.env.TRACE_CAPTURE_MODE;
    }
  });

  it('records an upstream attempt span with the provider that served it (AC-8)', async () => {
    const response = await sendChat(false);
    await response.text();
    const traceId = newestTraceId();
    const attempt = queryAll<{ provider_id: string | null; outcome: string; detail_json: string }>(
      "SELECT provider_id, outcome, detail_json FROM request_trace_spans WHERE trace_id = ? AND stage = 'upstream' LIMIT 1",
      [traceId],
    )[0];
    expect(attempt).toBeDefined();
    expect(attempt?.provider_id).toBeTruthy();
    expect(attempt?.outcome).toBe('ok');
    // The attempt's own facts are queryable without decoding any stored prompt.
    const detail = JSON.parse(attempt!.detail_json) as { status?: number };
    expect(detail.status).toBe(200);
  });
});
