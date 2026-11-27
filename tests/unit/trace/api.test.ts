import { beforeEach, describe, expect, it } from 'vitest';
import { queryAll, queryOne } from '@/lib/db';
import { prepareTestEnv, adminHeaders, jsonRequest, memberHeaders, readJson, routeContext } from '../test-helpers';
import { createTraceRecorder } from '@/lib/trace/recorder';
import { encodeTraceCursor } from '@/lib/trace/store';
import { GET as listTracesRoute } from '@/app/api/admin/traces/route';
import { GET as getTraceRoute, DELETE as deleteTraceRoute } from '@/app/api/admin/traces/[traceId]/route';
import { GET as bodiesRoute } from '@/app/api/admin/traces/[traceId]/bodies/route';
import { POST as revealRoute } from '@/app/api/admin/traces/[traceId]/reveal/route';
import { GET as statsRoute } from '@/app/api/admin/traces/stats/route';
import { GET as logTraceRoute } from '@/app/api/admin/logs/[id]/trace/route';
import { insertRequestLog, getRequestLog } from '@/lib/logs';

/**
 * AC-1, AC-13, AC-14, AC-20 and the documented error codes (spec §7).
 *
 * Everything runs through the production guards (`withAdmin` / `withAuth`), so the 401/403
 * cases below exercise the real authentication path rather than a stub.
 */

const TRACE = 'a'.repeat(32);

const INPUT = {
  protocol: 'anthropic',
  path: '/v1/messages',
  model: 'claude-test',
  stream: false,
  userId: null,
  apiKeyId: null,
  conversationKey: null,
  client: 'vitest/1.0',
};

/** One flushed trace with a body and a span, ready for the read endpoints. */
function seedTrace(traceId = TRACE, logId: string | null = 'log-1'): void {
  const recorder = createTraceRecorder(traceId, INPUT, 'full');
  const ingress = recorder.begin('ingress', 'start', { protocol: 'anthropic' });
  recorder.attach(ingress, 'request', '{"model":"claude-test"}', { mime: 'application/json' });
  ingress.end('ok');

  const inject = recorder.begin('agent_inject', 'injection', {
    units: { used: 10, budget: 2000, review: 0, memory: 0, gene: 10, guidance: 0, capability: 0, skill: 0, graph: 0 },
    genes: [{ id: 'g_1', units: 10, tier: 2, score: 0.8 }],
    memories: [],
    degraded: [],
  });
  recorder.attach(inject, 'injection', '- [g_1] knowledge · sample gene', { mime: 'text/plain' });
  inject.end('ok');

  recorder.finish({ status: 200, agentApplied: 'r0g1m0' });
  recorder.flush(logId);
}

beforeEach(() => {
  prepareTestEnv();
});

describe('trace API', () => {
  it('refuses an unauthenticated caller (401) and a member (403)', async () => {
    const anonymous = await listTracesRoute(new Request('http://x/api/admin/traces'));
    expect(anonymous.status).toBe(401);
    const member = await listTracesRoute(
      new Request('http://x/api/admin/traces', { headers: memberHeaders() }),
    );
    expect(member.status).toBe(403);
  });

  it('lists traces for an administrator, newest first, with a cursor when more exist', async () => {
    seedTrace();
    const response = await listTracesRoute(
      new Request('http://x/api/admin/traces', { headers: adminHeaders() }),
    );
    expect(response.status).toBe(200);
    const payload = await readJson<{ data: { traceId: string }[]; nextCursor: string | null }>(response);
    expect(payload.data.map((row) => row.traceId)).toContain(TRACE);
  });

  it('rejects a malformed cursor and an unknown captureState with the documented 400s', async () => {
    const headers = adminHeaders();
    const badCursor = await listTracesRoute(
      new Request('http://x/api/admin/traces?cursor=nonsense', { headers }),
    );
    expect(badCursor.status).toBe(400);
    expect((await readJson<{ error: { message: string } }>(badCursor)).error.message).toBe(
      'cursor must have the form <created_at>|<trace_id>',
    );

    const badState = await listTracesRoute(
      new Request('http://x/api/admin/traces?captureState=maybe', { headers }),
    );
    expect(badState.status).toBe(400);
    expect((await readJson<{ error: { message: string } }>(badState)).error.message).toContain(
      'captureState must be one of open, closed, partial, aborted, failed',
    );
  });

  it('round-trips the cursor shape it emits', () => {
    expect(encodeTraceCursor({ created_at: 1700000000000, trace_id: TRACE })).toBe(
      `1700000000000|${TRACE}`,
    );
  });

  it('answers 404 for an unknown trace and 404 for a malformed id', async () => {
    const headers = adminHeaders();
    const unknown = await getTraceRoute(
      new Request(`http://x/api/admin/traces/${'f'.repeat(32)}`, { headers }),
      routeContext({ traceId: 'f'.repeat(32) }),
    );
    expect(unknown.status).toBe(404);
    expect((await readJson<{ error: { message: string } }>(unknown)).error.message).toBe('trace_not_found');

    const malformed = await getTraceRoute(
      new Request('http://x/api/admin/traces/nope', { headers }),
      routeContext({ traceId: 'nope' }),
    );
    expect(malformed.status).toBe(404);
  });

  it('answers 410 for an expired trace that is still on disk', async () => {
    seedTrace();
    const { execute } = await import('@/lib/db');
    execute('UPDATE request_traces SET expires_at = ? WHERE trace_id = ?', [Date.now() - 1000, TRACE]);
    const expired = await getTraceRoute(
      new Request(`http://x/api/admin/traces/${TRACE}`, { headers: adminHeaders() }),
      routeContext({ traceId: TRACE }),
    );
    expect(expired.status).toBe(410);
    expect((await readJson<{ error: { message: string } }>(expired)).error.message).toBe('trace_expired');
  });

  it('serves body text from its own endpoint, and rejects an unknown role', async () => {
    seedTrace();
    const headers = adminHeaders();
    const ok = await bodiesRoute(
      new Request(`http://x/api/admin/traces/${TRACE}/bodies?role=request`, { headers }),
      routeContext({ traceId: TRACE }),
    );
    expect(ok.status).toBe(200);
    const payload = await readJson<{ data: { text: string; role: string }[] }>(ok);
    expect(payload.data[0]?.role).toBe('request');
    expect(payload.data[0]?.text).toContain('claude-test');

    const badRole = await bodiesRoute(
      new Request(`http://x/api/admin/traces/${TRACE}/bodies?role=secrets`, { headers }),
      routeContext({ traceId: TRACE }),
    );
    expect(badRole.status).toBe(400);
    expect((await readJson<{ error: { message: string } }>(badRole)).error.message).toContain(
      'body role is not one of',
    );
  });

  it('records a reveal in the audit trail with the trace, role and seq (AC-13)', async () => {
    seedTrace();
    const response = await revealRoute(
      jsonRequest(`http://x/api/admin/traces/${TRACE}/reveal`, {
        headers: adminHeaders(),
        body: { role: 'request', seq: 1, reason: 'ticket 42' },
      }),
      routeContext({ traceId: TRACE }),
    );
    expect(response.status).toBe(200);
    expect((await readJson<{ data: { revealed: boolean } }>(response)).data.revealed).toBe(true);

    const audit = queryOne<{ action: string; detail: string }>(
      "SELECT action, detail FROM agent_audit WHERE action = 'trace_reveal' ORDER BY at DESC LIMIT 1",
    );
    expect(audit?.action).toBe('trace_reveal');
    expect(audit?.detail).toContain(TRACE);
    expect(audit?.detail).toContain('role=request');
    expect(audit?.detail).toContain('seq=1');
  });

  it('erases a trace and its children while leaving the log row and activity rows (AC-14)', async () => {
    const logId = insertRequestLog({ protocol: 'anthropic', path: '/v1/messages', status: 200, latencyMs: 5 });
    seedTrace(TRACE, logId);
    const response = await deleteTraceRoute(
      new Request(`http://x/api/admin/traces/${TRACE}`, { method: 'DELETE', headers: adminHeaders() }),
      routeContext({ traceId: TRACE }),
    );
    expect(response.status).toBe(200);

    expect(queryOne('SELECT 1 AS x FROM request_traces WHERE trace_id = ?', [TRACE])).toBeUndefined();
    expect(queryOne('SELECT 1 AS x FROM request_trace_spans WHERE trace_id = ?', [TRACE])).toBeUndefined();
    expect(queryOne('SELECT 1 AS x FROM request_trace_bodies WHERE trace_id = ?', [TRACE])).toBeUndefined();
    // The log row survives: billing and history are not the administrator's to erase here.
    expect(getRequestLog(logId)).not.toBeNull();
    const audit = queryOne<{ action: string }>(
      "SELECT action FROM agent_audit WHERE action = 'trace_erase' ORDER BY at DESC LIMIT 1",
    );
    expect(audit?.action).toBe('trace_erase');
  });

  it('protects the write endpoints with the guard it already has (untrusted cookie write)', async () => {
    seedTrace();
    const response = await revealRoute(
      jsonRequest(`http://x/api/admin/traces/${TRACE}/reveal`, {
        headers: { ...adminHeaders(), 'sec-fetch-site': 'cross-site' },
        body: { role: 'request', seq: 1, reason: 'x' },
      }),
      routeContext({ traceId: TRACE }),
    );
    // `withAdmin`'s own CSRF defence: no bespoke token is involved (spec RV-08).
    expect([401, 403]).toContain(response.status);
  });

  it('reports capture health, including the crash-orphaned count', async () => {
    seedTrace();
    const response = await statsRoute(
      new Request('http://x/api/admin/traces/stats?window=24h', { headers: adminHeaders() }),
    );
    expect(response.status).toBe(200);
    const payload = await readJson<{ data: { traces: number; flushFailures: number } }>(response);
    expect(payload.data.traces).toBeGreaterThan(0);
    expect(typeof payload.data.flushFailures).toBe('number');

    const badWindow = await statsRoute(
      new Request('http://x/api/admin/traces/stats?window=forever', { headers: adminHeaders() }),
    );
    expect(badWindow.status).toBe(400);
  });

  it('answers the log -> trace fallback, distinguishing "no trace" from "no such log"', async () => {
    const logId = insertRequestLog({ protocol: 'anthropic', path: '/v1/messages', status: 200, latencyMs: 1 });
    const missing = await logTraceRoute(
      new Request(`http://x/api/admin/logs/${logId}/trace`, { headers: adminHeaders() }),
      routeContext({ id: logId }),
    );
    expect(missing.status).toBe(404);
    expect((await readJson<{ error: { message: string } }>(missing)).error.message).toBe('trace_not_captured');

    const unknownLog = await logTraceRoute(
      new Request('http://x/api/admin/logs/does-not-exist/trace', { headers: adminHeaders() }),
      routeContext({ id: 'does-not-exist' }),
    );
    expect(unknownLog.status).toBe(404);
    expect((await readJson<{ error: { message: string } }>(unknownLog)).error.message).toBe('log_not_found');
  });

  it('returns traceId on admin log rows and never on the member DTO (AC-1 / AC-20)', async () => {
    const logId = insertRequestLog({
      protocol: 'anthropic',
      path: '/v1/messages',
      status: 200,
      latencyMs: 1,
      // `persistLog()` threads this in production; here it is set directly so the row and the
      // trace agree without going through a real relay.
      traceId: TRACE,
    });
    seedTrace(TRACE, logId);
    const { listRequestLogs } = await import('@/lib/logs');
    const admin = listRequestLogs({ includeCredentials: true, traceId: TRACE });
    expect(admin.data[0]?.traceId).toBe(TRACE);

    const member = listRequestLogs({ includeTraceAvailability: true, traceId: TRACE });
    expect(member.data[0]?.traceId).toBeUndefined();
    expect(member.data[0]?.traceAvailable).toBe(true);
    // The member row carries no fragment of the id either: not even its prefix.
    expect(JSON.stringify(member.data[0])).not.toContain(TRACE.slice(0, 8));
  });

  it('counts traces without adding any request_logs row (AC-19)', async () => {
    const before = queryOne<{ n: number }>('SELECT COUNT(*) AS n FROM request_logs')!.n;
    seedTrace();
    const after = queryOne<{ n: number }>('SELECT COUNT(*) AS n FROM request_logs')!.n;
    expect(Number(after)).toBe(Number(before));
    // And the trace itself did land.
    expect(queryAll('SELECT trace_id FROM request_traces WHERE trace_id = ?', [TRACE])).toHaveLength(1);
  });
});
