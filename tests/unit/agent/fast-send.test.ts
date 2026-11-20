import { beforeEach, describe, expect, it } from 'vitest';
import { resetLearnedTokenFieldsForTests } from '@/lib/agent/fast/payload';
import { sendCandidate, type SendContext } from '@/lib/agent/fast/send';
import { listFastCandidates, resolveFastTarget } from '@/lib/agent/fast/target';
import { cadenceVerdict } from '@/lib/agent/reflection/cadence';
import { decideReview } from '@/lib/agent/reflection/reviewer';
import type { ReflectionSettings } from '@/lib/agent/types';
import { prepareTestEnv } from '../test-helpers';
import { makePool } from '../provider-credentials/fixtures';
import { errorResponse, jsonResponse, recordingFetch } from '../relay-routing/fixtures';
import { assistant, call, conversation, user } from './helpers/conv';

const ANTHROPIC_OK = {
  content: [{ type: 'text', text: 'OK' }],
  usage: { input_tokens: 7, output_tokens: 2 },
};

function contextFor(fetchImpl: typeof fetch, signal?: AbortSignal): SendContext {
  const merged = signal ?? new AbortController().signal;
  return {
    protocol: 'anthropic',
    budget: { remaining: 3, calls: 0 },
    signal: merged,
    timeout: null,
    external: signal,
    fetchImpl,
  };
}

function candidateFor(providerId: string) {
  const resolved = resolveFastTarget({ kind: 'provider', providerId, modelId: 'haiku-x' });
  const [candidate] = resolved ? listFastCandidates(resolved) : [];
  if (!candidate) throw new Error('no candidate');
  return candidate;
}

beforeEach(() => {
  prepareTestEnv();
  resetLearnedTokenFieldsForTests();
});

describe('sendCandidate (AC-63: the RawSend shape is pinned)', () => {
  it('reports status, body and usage for a served answer and no failure', async () => {
    const pool = makePool({ keyCount: 1 });
    const upstream = recordingFetch([jsonResponse(ANTHROPIC_OK)]);
    const raw = await sendCandidate(contextFor(upstream), candidateFor(pool.provider.id), '{"x":1}', 0);
    expect(raw.failure).toBeNull();
    expect(raw.status).toBe(200);
    expect(JSON.parse(raw.text)).toMatchObject({ content: [{ text: 'OK' }] });
    expect(raw.usage).toEqual({ inputTokens: 7, outputTokens: 2 });
    expect(upstream.calls).toHaveLength(1);
  });

  it('keeps the HTTP status and the redacted error body of a rejection', async () => {
    const pool = makePool({ keyCount: 1 });
    const body = { error: { type: 'invalid_request_error', message: `bad ${pool.keys[0]}` } };
    const upstream = recordingFetch([errorResponse(body, 400)]);
    const raw = await sendCandidate(contextFor(upstream), candidateFor(pool.provider.id), '{}', 0);
    expect(raw.status).toBe(400);
    expect(raw.failure?.reason).toBe('upstream_error');
    expect(raw.text).toContain('invalid_request_error');
    expect(raw.text).not.toContain(pool.keys[0] as string);
    expect(raw.failure?.detail.length).toBeLessThanOrEqual(200);
  });

  it('classifies a caller abort as aborted rather than timeout', async () => {
    const pool = makePool({ keyCount: 1 });
    const controller = new AbortController();
    controller.abort();
    const raw = await sendCandidate(
      contextFor(recordingFetch([jsonResponse(ANTHROPIC_OK)]), controller.signal),
      candidateFor(pool.provider.id),
      '{}',
      0,
    );
    expect(raw.failure?.reason).toBe('aborted');
    expect(raw.status).toBeNull();
  });
});

const SETTINGS: ReflectionSettings = {
  mode: 'after',
  everyTurns: 3,
  contextTurns: 8,
  maxChars: 600,
  maxPerConversation: 4,
  when: 'agentic',
  focus: '',
  ttlSec: 600,
};
const IDLE = { reviews: 0, lastReviewTurn: 0, inFlight: false };

describe('cadenceVerdict (R0-2)', () => {
  it('keeps the veto order: cap, single flight, cadence, failure signal', () => {
    const base = { settings: SETTINGS, turn: 3, lastToolFailed: false };
    expect(cadenceVerdict({ ...base, state: { ...IDLE, reviews: 4 } })).toBe('skip_cap');
    expect(cadenceVerdict({ ...base, state: { ...IDLE, inFlight: true } })).toBe('skip_in_flight');
    expect(cadenceVerdict({ ...base, state: IDLE })).toBe('cadence');
    expect(cadenceVerdict({ ...base, turn: 4, state: IDLE })).toBe('skip_cadence');
    expect(cadenceVerdict({ ...base, turn: 4, lastToolFailed: true, state: IDLE })).toBe('failure_signal');
    const tooSoon = { ...IDLE, lastReviewTurn: 3 };
    expect(cadenceVerdict({ ...base, turn: 4, lastToolFailed: true, state: tooSoon })).toBe('skip_cadence');
  });

  it('is what decideReview consults once the response counts as successful', () => {
    const conv = conversation([user('go'), assistant('a', [call('1', 'x')]), user('ok'), assistant('b', [call('2', 'x')])]);
    const outcome = { status: 200, complete: true, aborted: false, toolCalls: [{ name: 'x' }] };
    const decision = decideReview({
      settings: SETTINGS,
      conv,
      outcome: outcome as never,
      state: IDLE,
      lastToolFailed: false,
    });
    expect(decision).toEqual({ review: true, turn: 3, reason: 'cadence' });
  });
});
