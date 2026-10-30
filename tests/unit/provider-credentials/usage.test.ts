import { beforeEach, describe, expect, it } from 'vitest';
import { execute, queryAll } from '@/lib/db';
import {
  CredentialNotFoundError,
  clearUsageCache,
  getCredentialUsage,
} from '@/lib/provider-credentials';
import { newId } from '@/lib/crypto';
import { prepareTestEnv } from '../test-helpers';
import { makePool } from './fixtures';

const HOUR = 3_600_000;
const NOW = Math.floor(Date.now() / HOUR) * HOUR + 30 * 60_000;

interface LogSpec {
  credentialId: string | null;
  at: number;
  status?: number;
  attempts?: number;
  latency?: number;
  input?: number;
  output?: number;
}

function log(spec: LogSpec): void {
  execute(
    `INSERT INTO request_logs
       (id, created_at, protocol, path, status, latency_ms, input_tokens, output_tokens,
        credential_id, credential_attempts)
     VALUES (?, ?, 'anthropic', '/v1/messages', ?, ?, ?, ?, ?, ?)`,
    [
      newId(),
      spec.at,
      spec.status ?? 200,
      spec.latency ?? 100,
      spec.input ?? 10,
      spec.output ?? 20,
      spec.credentialId,
      spec.attempts ?? 1,
    ],
  );
}

beforeEach(() => {
  prepareTestEnv();
  clearUsageCache();
});

describe('getCredentialUsage', () => {
  it('counts requests, failures, failovers, latency and tokens per key', () => {
    const { provider, ids } = makePool({ keyCount: 3 });
    const [a, b, c] = ids as [string, string, string];
    // a: 8 requests (2 failed with 429/500, 1 client 400 that is not the key's fault).
    for (let index = 0; index < 5; index += 1) log({ credentialId: a, at: NOW - 60_000 });
    log({ credentialId: a, at: NOW - 60_000, status: 429, attempts: 2, latency: 300 });
    log({ credentialId: a, at: NOW - 60_000, status: 500, attempts: 2, latency: 500 });
    log({ credentialId: a, at: NOW - 60_000, status: 400 });
    // b: 10 plain successes; c: 2 with failover.
    for (let index = 0; index < 10; index += 1) {
      log({ credentialId: b, at: NOW - 2 * HOUR, latency: 50, input: 1, output: 2 });
    }
    log({ credentialId: c, at: NOW - 10_000, attempts: 3 });
    log({ credentialId: c, at: NOW - 10_000, attempts: 2 });
    // Outside the window, without a credential, and of a deleted key: not counted.
    log({ credentialId: a, at: NOW - 30 * HOUR });
    log({ credentialId: null, at: NOW - 1_000, status: 503 });
    log({ credentialId: 'gone', at: NOW - 1_000 });

    const usage = getCredentialUsage(provider.id, { window: '24h', now: NOW });
    const row = (id: string) => usage.perCredential.find((entry) => entry.credentialId === id);
    expect(row(a)).toMatchObject({
      requests: 8,
      failures: 2,
      failovers: 2,
      inputTokens: 80,
      outputTokens: 160,
    });
    expect(row(a)?.avgLatencyMs).toBe(Math.round((5 * 100 + 300 + 500 + 100) / 8));
    expect(row(b)).toMatchObject({ requests: 10, failures: 0, failovers: 0, avgLatencyMs: 50 });
    expect(row(c)).toMatchObject({ requests: 2, failovers: 2 });
    expect(usage.pool).toMatchObject({ requests: 20, failures: 2 });
    expect(usage.pool.failoverRate).toBeCloseTo(4 / 20);
    expect(usage.pool.buckets).toHaveLength(25);
    expect(usage.pool.buckets.reduce((sum, bucket) => sum + bucket.requests, 0)).toBe(20);
  });

  it('uses the window and returns a single key series on request', () => {
    const { provider, ids } = makePool({ keyCount: 2 });
    log({ credentialId: ids[0] as string, at: NOW - 10 * 60_000 });
    log({ credentialId: ids[1] as string, at: NOW - 20 * 60_000 });
    log({ credentialId: ids[0] as string, at: NOW - 3 * HOUR });
    const hour = getCredentialUsage(provider.id, { window: '1h', now: NOW });
    expect(hour.pool.requests).toBe(2);
    expect(hour.pool.buckets).toHaveLength(13);
    const week = getCredentialUsage(provider.id, {
      window: '7d',
      credentialId: ids[0] as string,
      now: NOW,
    });
    expect(week.pool.requests).toBe(3);
    expect(week.buckets?.reduce((sum, bucket) => sum + bucket.requests, 0)).toBe(2);
    expect(hour.buckets).toBeUndefined();
  });

  it('caches for 15 seconds unless asked to refresh', () => {
    const { provider, ids } = makePool({ keyCount: 1 });
    log({ credentialId: ids[0] as string, at: NOW - 1_000 });
    expect(getCredentialUsage(provider.id, { now: NOW }).pool.requests).toBe(1);
    log({ credentialId: ids[0] as string, at: NOW - 500 });
    expect(getCredentialUsage(provider.id, { now: NOW + 5_000 }).pool.requests).toBe(1);
    expect(getCredentialUsage(provider.id, { now: NOW + 5_000, fresh: true }).pool.requests).toBe(2);
    expect(getCredentialUsage(provider.id, { now: NOW + 16_000 }).pool.requests).toBe(2);
  });

  it('rejects a bad window, an unknown provider and a key of another provider', () => {
    const one = makePool({ keyCount: 1, name: 'one' });
    const two = makePool({ keyCount: 1, name: 'two', keys: ['sk-two-secret-0001-abcdefghij'] });
    expect(() => getCredentialUsage(one.provider.id, { window: '30d' })).toThrow(/window must be/);
    expect(() => getCredentialUsage('missing')).toThrow(CredentialNotFoundError);
    expect(() =>
      getCredentialUsage(one.provider.id, { credentialId: two.ids[0] as string }),
    ).toThrow(CredentialNotFoundError);
  });

  it('reads through the credential index', () => {
    const { provider } = makePool({ keyCount: 1 });
    getCredentialUsage(provider.id, { now: NOW });
    const plan = queryAll<{ detail: string }>(
      `EXPLAIN QUERY PLAN
       SELECT COUNT(*) FROM request_logs r
         JOIN provider_credentials c ON c.id = r.credential_id
        WHERE c.provider_id = ? AND r.created_at >= ? GROUP BY r.credential_id`,
      [provider.id, NOW],
    )
      .map((row) => row.detail)
      .join('\n');
    expect(plan).toContain('idx_request_logs_credential');
  });
});
