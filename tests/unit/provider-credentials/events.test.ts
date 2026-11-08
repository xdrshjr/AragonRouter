import { beforeEach, describe, expect, it, vi } from 'vitest';
import { execute, queryAll } from '@/lib/db';
import {
  EVENTS_PER_PROVIDER_MAX,
  EVENT_KINDS,
  appendCredentialEvent,
  bulkCredentialAction,
  createCredential,
  deleteCredential,
  listCredentialEvents,
  probeCredential,
  pruneCredentialEvents,
  recordCredentialOutcome,
  type CredentialVerdict,
} from '@/lib/provider-credentials';
import { prepareTestEnv } from '../test-helpers';
import { makePool } from './fixtures';

// Just ahead of the seeding import event, so these events are the newest ones.
const T0 = Date.now() + 60_000;

const invalid: CredentialVerdict = { kind: 'invalid', status: 401, message: 'bad key' };
const good: CredentialVerdict = { kind: 'ok', status: 200, message: null };
const flaky: CredentialVerdict = { kind: 'error', status: 502, message: 'bad gateway' };

beforeEach(() => {
  prepareTestEnv();
});

function book(
  id: string,
  verdict: CredentialVerdict,
  now: number,
  source: 'traffic' | 'probe' = 'traffic',
): void {
  recordCredentialOutcome({ credentialId: id, verdict, source, now });
}

function kinds(providerId: string): string[] {
  return listCredentialEvents({ providerId }, { limit: 200 }).data.map((event) => event.kind);
}

describe('credential events', () => {
  it('records health changes only, and 50 further successes add nothing', () => {
    const { provider, ids } = makePool({ keyCount: 1 });
    const id = ids[0] as string;
    book(id, invalid, T0);
    book(id, good, T0 + 10_000, 'probe');
    const before = listCredentialEvents({ providerId: provider.id }).data.filter(
      (event) => event.kind === 'health_changed',
    );
    expect(before.map((event) => [event.kind, event.fromHealth, event.toHealth])).toEqual([
      ['health_changed', 'invalid', 'ok'],
      ['health_changed', 'unknown', 'invalid'],
    ]);
    expect(before[0]).toMatchObject({ actor: 'system:probe', credentialId: id });
    expect(before[1]).toMatchObject({ actor: 'system:traffic', status: 401, detail: 'bad key' });

    for (let index = 0; index < 50; index += 1) book(id, good, T0 + 20_000 + index);
    const after = listCredentialEvents({ providerId: provider.id }).data;
    expect(after.filter((event) => event.kind === 'health_changed')).toHaveLength(2);
  });

  it('keeps a deleted credential in the timeline with its label snapshot', () => {
    const { provider } = makePool({ keyCount: 0, keys: [] });
    const created = createCredential(
      provider.id,
      { apiKey: 'sk-delete-me-secret-0001', label: 'Doomed' },
      T0,
      {},
      { actor: 'admin:u1' },
    );
    expect(
      deleteCredential(provider.id, created.id, { actor: 'admin:u2', now: T0 + 5 }).deleted,
    ).toBe(true);
    const events = listCredentialEvents({ providerId: provider.id, credentialId: created.id });
    expect(events.data.map((event) => [event.kind, event.label, event.actor])).toEqual([
      ['deleted', 'Doomed', 'admin:u2'],
      ['created', 'Doomed', 'admin:u1'],
    ]);
  });

  it('writes one summary event for a bulk action, not one per key', () => {
    const { provider, ids } = makePool({ keyCount: 6 });
    const before = kinds(provider.id).length;
    bulkCredentialAction(provider.id, 'disable', ids, T0, { actor: 'admin:u1' });
    const after = listCredentialEvents({ providerId: provider.id }).data;
    expect(after).toHaveLength(before + 1);
    expect(after[0]).toMatchObject({ kind: 'disabled', credentialId: '', actor: 'admin:u1' });
    expect(after[0]?.detail).toBe('disabled 6 credentials');
  });

  it('scrubs the key and key-shaped tokens from a detail, and clips it', () => {
    const { provider, ids } = makePool({ keyCount: 1 });
    appendCredentialEvent({
      providerId: provider.id,
      credentialId: ids[0] as string,
      label: 'x',
      kind: 'updated',
      detail: `leaked sk-pool-secret-0001-abcdefghij and another sk-live-1234567890abcdefXYZ ${'z'.repeat(400)}`,
      secrets: ['sk-pool-secret-0001-abcdefghij'],
      actor: 'system:probe',
    });
    const detail = listCredentialEvents({ providerId: provider.id }).data[0]?.detail ?? '';
    expect(detail).not.toContain('sk-pool-secret');
    expect(detail).not.toContain('sk-live-1234567890');
    expect(detail.length).toBeLessThanOrEqual(200);
  });

  it('never fails the caller when the event table is unavailable', () => {
    const { ids } = makePool({ keyCount: 1 });
    execute('DROP TABLE credential_events');
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    expect(() => book(ids[0] as string, invalid, T0)).not.toThrow();
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });

  it('suppresses a flapping key after six changes a minute and reports the count', () => {
    const { provider, ids } = makePool({ keyCount: 1 });
    const id = ids[0] as string;
    for (let flip = 0; flip < 8; flip += 1) {
      book(id, flip % 2 === 0 ? flaky : good, T0 + flip * 5_000);
    }
    const flips = () => kinds(provider.id).filter((kind) => kind === 'health_changed');
    expect(flips()).toHaveLength(6);
    book(id, flaky, T0 + 5 * 60_000);
    const newest = listCredentialEvents({ providerId: provider.id }).data[0];
    expect(newest?.detail).toContain('(+2 suppressed)');
  });

  it('prunes by age and by count per provider', () => {
    const { provider, ids } = makePool({ keyCount: 1 });
    const id = ids[0] as string;
    const insert = (index: number, at: number): void =>
      appendCredentialEvent({
        providerId: provider.id,
        credentialId: id,
        label: 'k',
        kind: 'updated',
        detail: String(index),
        actor: 'system:probe',
        now: at,
      });
    insert(0, T0 - 40 * 24 * 3600_000);
    for (let index = 1; index <= EVENTS_PER_PROVIDER_MAX + 20; index += 1) insert(index, T0 + index);
    pruneCredentialEvents(provider.id, T0 + EVENTS_PER_PROVIDER_MAX + 100);
    const total = queryAll<{ total: number }>(
      'SELECT COUNT(*) AS total FROM credential_events WHERE provider_id = ?',
      [provider.id],
    )[0]?.total;
    expect(total).toBe(EVENTS_PER_PROVIDER_MAX);
    const oldest = listCredentialEvents({ providerId: provider.id }, { limit: 200 }).data;
    expect(oldest[0]?.detail).toBe(String(EVENTS_PER_PROVIDER_MAX + 20));
  });

  it('has no probe kind, and a probe is attributed to its actor when health changes', async () => {
    expect(EVENT_KINDS as readonly string[]).not.toContain('probe');
    const { provider, ids } = makePool({ keyCount: 1 });
    const fetchImpl = vi.fn(async () => new Response('no', { status: 401 })) as unknown as typeof fetch;
    await probeCredential(provider.id, ids[0] as string, {
      fetchImpl,
      actor: 'admin:u9',
      inference: false,
    });
    const events = listCredentialEvents({ providerId: provider.id }).data;
    expect(events.filter((event) => event.kind === 'health_changed')).toHaveLength(1);
    expect(events[0]).toMatchObject({ actor: 'admin:u9', toHealth: 'invalid' });
  });

  it('rejects an unknown kind filter and a malformed cursor, and pages newest first', () => {
    const { provider, ids } = makePool({ keyCount: 1 });
    for (let index = 0; index < 5; index += 1) {
      book(ids[0] as string, index % 2 === 0 ? invalid : good, T0 + index * 100_000);
    }
    expect(() => listCredentialEvents({ providerId: provider.id }, { kind: 'probe' })).toThrow(
      /kind must be one of/,
    );
    expect(() => listCredentialEvents({ providerId: provider.id }, { cursor: 'nope' })).toThrow(
      /cursor is not valid/,
    );
    const first = listCredentialEvents({ providerId: provider.id }, { limit: 2 });
    const second = listCredentialEvents(
      { providerId: provider.id },
      { limit: 2, cursor: first.nextCursor },
    );
    expect(first.data).toHaveLength(2);
    expect(second.data[0]?.id).not.toBe(first.data[0]?.id);
    expect((first.data[0]?.createdAt ?? '') >= (second.data[0]?.createdAt ?? '')).toBe(true);
  });
});
