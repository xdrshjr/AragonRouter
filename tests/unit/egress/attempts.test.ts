import { beforeEach, describe, expect, it } from 'vitest';
import { queryOne } from '@/lib/db';
import { createAirport } from '@/lib/egress/airports/crud';
import { sendThroughPlan } from '@/lib/egress/attempts';
import { putProviderEgress, resolveEgressPlan } from '@/lib/egress/binding';
import { createNode } from '@/lib/egress/nodes/crud';
import {
  EgressEngineError,
  EgressError,
  isNodeAttempt,
  type EgressAttempt,
  type EgressPlan,
} from '@/lib/egress/types';
import { createProvider } from '@/lib/providers';
import { prepareTestEnv } from '../test-helpers';

/**
 * The node retry loop and its one new switch, `retryAfterSend` (RW-2).
 *
 * The default is the behaviour every LLM call has always had: any tunnel failure moves on to
 * the next node. A paid media call turns the switch off, because a failure after the request
 * was written may mean the upstream is already working on it.
 */

const NOW = 1_700_000_000_000;

let plan: EgressPlan;
let nodeIds: string[];

beforeEach(() => {
  prepareTestEnv();
  const providerId = createProvider({
    name: 'Pool',
    protocol: 'anthropic',
    baseUrl: 'https://upstream.example.invalid',
  }).id;
  const airport = createAirport({
    name: 'Alpha',
    subscriptionUrl: 'https://sub.example.invalid/link?token=fake',
  });
  nodeIds = [0, 1].map(
    (index) =>
      createNode({
        airportId: airport.id,
        raw: {
          name: `HK-${index}`,
          protocol: 'socks5',
          server: `hk${index}.example.invalid`,
          port: 1080,
        },
      }).id,
  );
  putProviderEgress(
    providerId,
    { mode: 'airport', strategy: 'failover', airportIds: [airport.id] },
    NOW,
  );
  plan = resolveEgressPlan(providerId, NOW);
});

function nodeIdOf(attempt: EgressAttempt): string {
  if (!isNodeAttempt(attempt)) throw new Error('expected a node attempt');
  return attempt.node.id;
}

function failureCount(nodeId: string): number {
  return Number(
    queryOne<{ failure_count: number }>('SELECT failure_count FROM airport_nodes WHERE id = ?', [
      nodeId,
    ])?.failure_count,
  );
}

/** The first call fails with `first`, every later one answers 200. */
function scripted(first: Error): { calls: string[]; sendOnce: (a: EgressAttempt) => Promise<Response> } {
  const calls: string[] = [];
  return {
    calls,
    sendOnce: async (attempt) => {
      calls.push(nodeIdOf(attempt));
      if (calls.length === 1) throw first;
      return new Response('ok', { status: 200 });
    },
  };
}

describe('sendThroughPlan after a request was written', () => {
  it('moves_on_to_the_next_node_by_default_exactly_as_every_llm_call_does', async () => {
    const script = scripted(new EgressError('ECONNRESET', { requestSent: true }));

    const sent = await sendThroughPlan({ plan, callIndex: 0, sendOnce: script.sendOnce });

    expect(script.calls).toHaveLength(2);
    expect(new Set(script.calls).size).toBe(2);
    expect(sent.nodeAttempts).toBe(2);
  });

  it('stops_at_once_when_retryAfterSend_is_false_and_still_books_the_node', async () => {
    const script = scripted(new EgressError('ECONNRESET', { requestSent: true }));

    await expect(
      sendThroughPlan({ plan, callIndex: 0, sendOnce: script.sendOnce, retryAfterSend: false }),
    ).rejects.toMatchObject({ name: 'EgressError', requestSent: true });

    expect(script.calls).toHaveLength(1);
    expect(failureCount(script.calls[0] as string)).toBe(1);
    const other = nodeIds.find((id) => id !== script.calls[0]) as string;
    expect(failureCount(other)).toBe(0);
  });

  it('still_moves_on_when_retryAfterSend_is_false_but_the_request_never_left', async () => {
    const script = scripted(new EgressError('proxy rejected CONNECT: 403'));

    const sent = await sendThroughPlan({
      plan,
      callIndex: 0,
      sendOnce: script.sendOnce,
      retryAfterSend: false,
    });

    expect(script.calls).toHaveLength(2);
    expect(sent.nodeAttempts).toBe(2);
  });

  it('leaves_an_engine_failure_alone_whatever_the_switch_says', async () => {
    const script = scripted(new EgressEngineError('the egress core is not enabled'));

    await expect(
      sendThroughPlan({ plan, callIndex: 0, sendOnce: script.sendOnce, retryAfterSend: false }),
    ).rejects.toBeInstanceOf(EgressEngineError);

    expect(script.calls).toHaveLength(1);
    expect(failureCount(script.calls[0] as string)).toBe(0);
  });
});
