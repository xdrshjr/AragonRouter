import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { relay } from '@/lib/proxy';
import { prepareTestEnv } from '../test-helpers';
import {
  anthropicProvider,
  clientRequest,
  jsonResponse,
  makeRoute,
  recordingFetch,
  target,
} from './fixtures';

/**
 * C-ROUTE-CORE x C-ROUTE-RELAY: the strategies, seen from the client side.
 *
 * Every request below succeeds on its first attempt, so the target that appears in the
 * recorded upstream call is exactly the target the strategy picked. That is the only way
 * to observe a load-balancing decision end to end: counting which pool member actually
 * received the bytes.
 */

const BODY = {
  model: 'pool-balanced',
  max_tokens: 8,
  messages: [{ role: 'user', content: 'hi' }],
};

/** One successful upstream answer naming the model it was called with. */
function answer(model: string): () => Response {
  return () => jsonResponse({ id: `msg-${model}`, model });
}

describe('relay(): load distribution across the pool', () => {
  beforeEach(() => {
    prepareTestEnv();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('round-robin spreads four requests evenly over two targets', async () => {
    const first = anthropicProvider('first');
    const second = anthropicProvider('second');
    makeRoute({
      publicModelId: 'pool-balanced',
      strategy: 'round-robin',
      targets: [target(first, 'claude-a'), target(second, 'claude-b')],
    });

    const upstream = recordingFetch([
      answer('claude-a'),
      answer('claude-b'),
      answer('claude-a'),
      answer('claude-b'),
    ]);
    for (let request = 0; request < 4; request += 1) {
      const result = await relay({
        protocol: 'anthropic',
        request: clientRequest('anthropic', BODY),
        body: BODY,
        fetchImpl: upstream,
      });
      expect(result.response.status).toBe(200);
    }

    const served = upstream.calls.map((call) => call.body.model);
    expect(served).toEqual(['claude-a', 'claude-b', 'claude-a', 'claude-b']);
  });

  it('weighted honours a 1:3 share over four requests', async () => {
    const light = anthropicProvider('light');
    const heavy = anthropicProvider('heavy');
    makeRoute({
      publicModelId: 'pool-balanced',
      strategy: 'weighted',
      targets: [target(light, 'claude-light', { weight: 1 }), target(heavy, 'claude-heavy', { weight: 3 })],
    });

    const upstream = recordingFetch([
      answer('claude-heavy'),
      answer('claude-light'),
      answer('claude-heavy'),
      answer('claude-heavy'),
    ]);
    for (let request = 0; request < 4; request += 1) {
      await relay({
        protocol: 'anthropic',
        request: clientRequest('anthropic', BODY),
        body: BODY,
        fetchImpl: upstream,
      });
    }

    const served = upstream.calls.map((call) => call.body.model);
    // Smooth weighted round-robin: the heavy target takes three of the four turns, and
    // the light one is spread through the window instead of being front-loaded.
    expect(served.filter((model) => model === 'claude-heavy')).toHaveLength(3);
    expect(served.filter((model) => model === 'claude-light')).toHaveLength(1);
    expect(served).toEqual(['claude-heavy', 'claude-light', 'claude-heavy', 'claude-heavy']);
  });

  it('failover always starts at the primary while it is healthy', async () => {
    const primary = anthropicProvider('primary');
    const standby = anthropicProvider('standby');
    makeRoute({
      publicModelId: 'pool-balanced',
      strategy: 'failover',
      targets: [target(primary, 'claude-primary'), target(standby, 'claude-standby')],
    });

    const upstream = recordingFetch([answer('claude-primary'), answer('claude-primary')]);
    for (let request = 0; request < 2; request += 1) {
      await relay({
        protocol: 'anthropic',
        request: clientRequest('anthropic', BODY),
        body: BODY,
        fetchImpl: upstream,
      });
    }

    expect(upstream.calls.map((call) => call.body.model)).toEqual([
      'claude-primary',
      'claude-primary',
    ]);
  });
});
