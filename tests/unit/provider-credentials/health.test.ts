import { beforeEach, describe, expect, it } from 'vitest';
import { queryOne } from '@/lib/db';
import {
  EXHAUSTED_COOLDOWN_STEPS_MS,
  FAILURE_DEBOUNCE_MS,
  INVALID_COOLDOWN_STEPS_MS,
  RETRY_AFTER_MAX_MS,
  TRANSIENT_COOLDOWN_STEPS_MS,
  classifyCredentialStatus,
  cooldownFor,
  getCredential,
  parseRetryAfterMs,
  recordCredentialOutcome,
  resetCredentialHealth,
  type CredentialVerdict,
} from '@/lib/provider-credentials';
import { prepareTestEnv } from '../test-helpers';
import { makePool } from './fixtures';

const NOW = 1_700_000_000_000;

beforeEach(() => {
  prepareTestEnv();
});

describe('classifyCredentialStatus', () => {
  const kindOf = (status: number, bodyText = '', retryAfter: string | null = null): string =>
    classifyCredentialStatus({ status, bodyText, retryAfter, now: NOW }).kind;

  it('maps the status table row by row', () => {
    expect(kindOf(200)).toBe('ok');
    expect(kindOf(204)).toBe('ok');
    expect(kindOf(304)).toBe('ok');
    expect(kindOf(401)).toBe('invalid');
    expect(kindOf(403)).toBe('invalid');
    expect(kindOf(402)).toBe('exhausted');
    expect(kindOf(429)).toBe('rate_limited');
    expect(kindOf(408)).toBe('error');
    expect(kindOf(500)).toBe('error');
    expect(kindOf(503)).toBe('error');
    expect(kindOf(404)).toBe('request');
    expect(kindOf(413)).toBe('request');
    expect(kindOf(422)).toBe('request');
  });

  it('reads the body of 400/403/429 to tell a bad key or an empty wallet from the rest', () => {
    expect(kindOf(400, '{"error":"Invalid API key provided"}')).toBe('invalid');
    expect(kindOf(400, '{"error":"api_key is not valid"}')).toBe('invalid');
    expect(kindOf(400, '{"error":"messages: field required"}')).toBe('request');
    expect(kindOf(429, '{"error":{"code":"insufficient_quota"}}')).toBe('exhausted');
    expect(kindOf(429, 'You exceeded your current quota, check billing')).toBe('exhausted');
    expect(kindOf(403, 'credit balance is too low')).toBe('exhausted');
    expect(kindOf(429, 'slow down')).toBe('rate_limited');
  });

  it('parses Retry-After in seconds and as a date, clamped to 1 s .. 10 min', () => {
    expect(parseRetryAfterMs('30', NOW)).toBe(30_000);
    expect(parseRetryAfterMs('0', NOW)).toBe(1_000);
    expect(parseRetryAfterMs('99999', NOW)).toBe(RETRY_AFTER_MAX_MS);
    expect(parseRetryAfterMs(new Date(NOW + 45_000).toUTCString(), NOW)).toBe(45_000);
    expect(parseRetryAfterMs(new Date(NOW - 45_000).toUTCString(), NOW)).toBe(1_000);
    expect(parseRetryAfterMs('soon', NOW)).toBeNull();
    expect(parseRetryAfterMs(null, NOW)).toBeNull();
    expect(
      classifyCredentialStatus({ status: 429, retryAfter: '12', now: NOW }).retryAfterMs,
    ).toBe(12_000);
  });
});

describe('cooldown ladders', () => {
  it('climbs and then holds at the cap', () => {
    const ladder = (kind: 'invalid' | 'exhausted' | 'error', count: number): number[] =>
      Array.from({ length: count }, (_, index) => cooldownFor(kind, index + 1));
    expect(ladder('error', 4)).toEqual([...TRANSIENT_COOLDOWN_STEPS_MS, 300_000]);
    expect(ladder('invalid', 3)).toEqual([...INVALID_COOLDOWN_STEPS_MS, 1_800_000]);
    expect(ladder('exhausted', 3)).toEqual([...EXHAUSTED_COOLDOWN_STEPS_MS, 7_200_000]);
    expect(cooldownFor('rate_limited', 1, 7_000)).toBe(7_000);
    expect(cooldownFor('rate_limited', 3)).toBe(300_000);
  });
});

describe('recordCredentialOutcome', () => {
  const fail = (kind: 'invalid' | 'rate_limited' | 'error', status: number | null): CredentialVerdict => ({
    kind,
    status,
    message: `upstream responded ${status}`,
  });

  function pick(): { providerId: string; id: string } {
    const { provider, ids } = makePool({ keyCount: 1 });
    return { providerId: provider.id, id: ids[0] as string };
  }

  it('escalates consecutive failures and one success clears everything', () => {
    const { providerId, id } = pick();
    const book = (verdict: CredentialVerdict, now: number): void =>
      recordCredentialOutcome({ credentialId: id, source: 'traffic', verdict, now });

    book(fail('error', 502), NOW);
    expect(getCredential(providerId, id)).toMatchObject({ health: 'error', consecutiveFailures: 1 });
    book(fail('error', 502), NOW + 10_000);
    const after = queryOne<{ cooldown_until: number }>(
      'SELECT cooldown_until FROM provider_credentials WHERE id = ?',
      [id],
    );
    expect(after?.cooldown_until).toBe(NOW + 10_000 + 120_000);

    book({ kind: 'ok', status: 200, message: null }, NOW + 20_000);
    expect(getCredential(providerId, id)).toMatchObject({
      health: 'ok',
      consecutiveFailures: 0,
      cooldownUntil: null,
      lastError: null,
      successCount: 1,
      failureCount: 2,
    });
  });

  it('does not climb the ladder for a burst of failures from in-flight requests', () => {
    const { providerId, id } = pick();
    const book = (now: number): void =>
      recordCredentialOutcome({ credentialId: id, source: 'traffic', verdict: fail('error', 500), now });
    book(NOW);
    book(NOW + 1_000);
    book(NOW + FAILURE_DEBOUNCE_MS - 1);
    expect(getCredential(providerId, id)?.consecutiveFailures).toBe(1);
    book(NOW + FAILURE_DEBOUNCE_MS + 1);
    expect(getCredential(providerId, id)?.consecutiveFailures).toBe(2);
  });

  it('keeps probes out of the lifetime counters but moves health and the last-check columns', () => {
    const { providerId, id } = pick();
    recordCredentialOutcome({
      credentialId: id,
      source: 'probe',
      latencyMs: 87,
      verdict: fail('invalid', 401),
      now: NOW,
    });
    expect(getCredential(providerId, id)).toMatchObject({
      health: 'invalid',
      failureCount: 0,
      successCount: 0,
      lastCheckLatencyMs: 87,
      lastStatus: 401,
      lastUsedAt: null,
    });
    expect(getCredential(providerId, id)?.lastCheckedAt).toBe(new Date(NOW).toISOString());
  });

  it('an inconclusive probe changes neither health nor cooldown', () => {
    const { providerId, id } = pick();
    recordCredentialOutcome({ credentialId: id, source: 'traffic', verdict: fail('error', 500), now: NOW });
    const before = getCredential(providerId, id);
    recordCredentialOutcome({
      credentialId: id,
      source: 'probe',
      inconclusive: true,
      latencyMs: 12,
      verdict: { kind: 'request', status: 404, message: 'endpoint /v1/models is not offered' },
      now: NOW + 1_000,
    });
    const after = getCredential(providerId, id);
    expect(after).toMatchObject({
      health: before?.health,
      consecutiveFailures: before?.consecutiveFailures,
      cooldownUntil: before?.cooldownUntil,
      lastStatus: 404,
    });
    expect(after?.lastError).toContain('not offered');
  });

  it('ignores outcomes that blame the request or the client, and scrubs the key from last_error', () => {
    const { providerId, id } = pick();
    recordCredentialOutcome({
      credentialId: id,
      source: 'traffic',
      verdict: { kind: 'request', status: 422, message: 'bad body' },
    });
    recordCredentialOutcome({
      credentialId: id,
      source: 'traffic',
      verdict: { kind: 'aborted', status: null, message: null },
    });
    expect(getCredential(providerId, id)).toMatchObject({ health: 'unknown', failureCount: 0 });

    recordCredentialOutcome({
      credentialId: id,
      source: 'traffic',
      secrets: ['sk-leaky-secret-value'],
      verdict: { kind: 'invalid', status: 401, message: 'bad key sk-leaky-secret-value' },
    });
    expect(getCredential(providerId, id)?.lastError).not.toContain('sk-leaky-secret-value');
  });

  it('resets health on request', () => {
    const { providerId, id } = pick();
    recordCredentialOutcome({ credentialId: id, source: 'traffic', verdict: fail('invalid', 401) });
    expect(resetCredentialHealth([id])).toBe(1);
    expect(getCredential(providerId, id)).toMatchObject({
      health: 'unknown',
      consecutiveFailures: 0,
      cooldownUntil: null,
      lastError: null,
    });
    expect(resetCredentialHealth([])).toBe(0);
  });
});
