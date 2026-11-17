import { beforeEach, describe, expect, it, vi } from 'vitest';
import { evaluateCapabilityLevels } from '@/lib/alerts/capability-evaluator';
import { evaluateAlerts, resetAlertStateForTests } from '@/lib/alerts/evaluator';
import { saveWebhook } from '@/lib/alerts/webhook-config';
import type { TransportRequest } from '@/lib/alerts/webhook-delivery';
import { appendCredentialEvent } from '@/lib/provider-credentials';
import { stopPatrolScheduler } from '@/lib/provider-credentials/patrol-scheduler';
import { prepareTestEnv } from '../test-helpers';
import { makePool } from '../provider-credentials/fixtures';

/**
 * The media pools are evaluated inside the LLM beat. A failure of that pass must not take the
 * LLM keys' own notices down with it (W3-3): the auto-disabled drain comes after it.
 */

vi.mock('@/lib/alerts/capability-evaluator', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/alerts/capability-evaluator')>()),
  evaluateCapabilityLevels: vi.fn(),
}));

const MIN = 60_000;
const T0 = 1_800_000_000_000;

function recorder(): { events: string[]; transport: (request: TransportRequest) => Promise<{ status: number }> } {
  const events: string[] = [];
  return {
    events,
    transport: async (request) => {
      events.push(String((JSON.parse(request.body) as { event: string }).event));
      return { status: 200 };
    },
  };
}

beforeEach(() => {
  // `restoreMocks` clears the implementation of every mock between tests, so it is set here.
  vi.mocked(evaluateCapabilityLevels).mockRejectedValue(new Error('SQLITE_BUSY: database is locked'));
  prepareTestEnv();
  resetAlertStateForTests();
  stopPatrolScheduler();
});

describe('a failing media pool pass', () => {
  it('still_lets_the_llm_auto_disabled_notice_through_in_the_same_beat', async () => {
    const pool = makePool({ keyCount: 3 });
    saveWebhook({
      url: 'https://hooks.example.com/a',
      secret: 'whsec-12345678',
      events: ['credential.auto_disabled'],
    });
    const receiver = recorder();
    const run = (now: number) =>
      evaluateAlerts({ now, transport: receiver.transport, allowPrivate: false });
    await run(T0); // creates the cursor
    appendCredentialEvent({
      providerId: pool.provider.id,
      credentialId: pool.ids[0] as string,
      label: 'Key A',
      kind: 'auto_disabled',
      actor: 'system:patrol',
      detail: 'three invalid results',
    });
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);

    await run(T0 + MIN);

    expect(receiver.events).toEqual(['credential.auto_disabled']);
    expect(logged).toHaveBeenCalledWith(
      '[alerts] media pool evaluation failed:',
      expect.stringContaining('SQLITE_BUSY'),
    );
  });
});
