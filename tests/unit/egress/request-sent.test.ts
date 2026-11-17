import { afterEach, describe, expect, it } from 'vitest';
import { resetNodeAgents } from '@/lib/egress/dialer/agent';
import { requestThroughNode } from '@/lib/egress/dialer/request';
import { EgressError } from '@/lib/egress/types';
import {
  startStubEgress,
  waitUntil,
  type StubEgress,
  type TunnelBehaviour,
  type UpstreamReply,
} from '../egress-stub';

/**
 * `EgressError.requestSent`: did the request leave for the socket before the failure?
 *
 * The design rests on one assumption about Node: `ClientRequest` emits `finish` once the last
 * byte is written to the socket, and with a tunnelling agent the socket only exists after the
 * tunnel is up. These tests run a real `CONNECT` proxy and a real upstream to check it, for
 * the three ways a node can fail: it refuses the tunnel, it drops the client after the
 * request was written, and the upstream goes silent. Mocking the socket would only repeat the
 * assumption back.
 */

const BODY = JSON.stringify({ prompt: 'a red apple' });

let egress: StubEgress | null = null;

afterEach(async () => {
  await egress?.close();
  egress = null;
  resetNodeAgents();
});

function replyFor(options: { reply?: 'hang' | 'compressed' }): UpstreamReply {
  if (options.reply === 'hang') return 'hang';
  const headers = options.reply === 'compressed' ? { 'content-encoding': 'gzip' } : undefined;
  return { status: 200, body: '{"ok":true}', headers };
}

async function sendThrough(
  script: (dial: number) => TunnelBehaviour,
  options: { reply?: 'hang' | 'compressed'; timeoutMs?: number } = {},
): Promise<unknown> {
  egress = await startStubEgress({
    reply: () => replyFor(options),
    script,
    proxyCount: 1,
  });
  try {
    await requestThroughNode({
      route: {
        kind: 'node',
        credential: null,
        node: {
          id: 'node-1',
          airportId: 'airport-1',
          airportName: 'Stub',
          name: 'stub-node',
          protocol: 'http',
          server: '127.0.0.1',
          port: egress.proxies[0]?.port ?? 0,
          transport: null,
          security: null,
          sni: null,
          coreName: null,
          engine: 'builtin',
          enabled: true,
          position: 0,
          health: 'unknown',
          cooldownUntil: null,
          consecutiveFailures: 0,
          lastLatencyMs: null,
        },
      },
      url: `http://127.0.0.1:${egress.upstream.port}/api/v3/images/generations`,
      method: 'POST',
      headers: new Headers({ 'content-type': 'application/json' }),
      body: BODY,
      timeoutMs: options.timeoutMs ?? 5000,
    });
  } catch (error) {
    return error;
  }
  throw new Error('expected the request to fail');
}

describe('EgressError.requestSent', () => {
  it('defaults_to_false_so_every_existing_caller_is_unchanged', () => {
    expect(new EgressError('boom').requestSent).toBe(false);
    expect(new EgressError('boom', { requestSent: true }).requestSent).toBe(true);
  });

  it('is_false_when_the_node_refuses_the_tunnel', async () => {
    const error = await sendThrough(() => 'refuse');

    expect(error).toBeInstanceOf(EgressError);
    expect((error as EgressError).requestSent).toBe(false);
    expect(egress?.upstream.requests).toEqual([]);
  });

  it('is_true_when_the_client_is_dropped_after_the_request_was_written', async () => {
    const error = await sendThrough(() => 'cut-after-request');

    expect(error).toBeInstanceOf(EgressError);
    expect((error as EgressError).requestSent).toBe(true);
    // The upstream really did receive the request: the failure is "answer lost", not "never sent".
    await waitUntil(() => egress?.upstream.requests.length === 1);
  });

  it('is_true_when_the_answer_arrives_compressed_and_is_refused', async () => {
    const error = await sendThrough(() => 'tunnel', { reply: 'compressed' });

    expect(error).toBeInstanceOf(EgressError);
    expect((error as EgressError).message).toContain('compressed');
    // Headers came back, so the upstream has the request: a paid call must not be re-sent.
    expect((error as EgressError).requestSent).toBe(true);
    await waitUntil(() => egress?.upstream.requests.length === 1);
  });

  it('is_true_when_the_upstream_goes_silent_and_the_idle_timeout_fires', async () => {
    const error = await sendThrough(() => 'tunnel', { reply: 'hang', timeoutMs: 300 });

    expect(error).toBeInstanceOf(EgressError);
    expect((error as EgressError).message).toContain('timed out');
    expect((error as EgressError).requestSent).toBe(true);
  });
});
