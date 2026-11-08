import { beforeEach, describe, expect, it } from 'vitest';
import { open } from '@/lib/crypto';
import { queryOne } from '@/lib/db';
import { createProvider, deleteProvider, listProviders, updateProvider } from '@/lib/providers';
import {
  CredentialNotFoundError,
  CredentialValidationError,
  PROVIDER_CREDENTIALS_MAX,
  bulkCredentialAction,
  createCredential,
  deleteCredential,
  getCredential,
  importCredentials,
  listCredentials,
  recordCredentialOutcome,
  summarizeCredentials,
  updateCredential,
} from '@/lib/provider-credentials';
import { prepareTestEnv } from '../test-helpers';
import { makePool, poolKeys } from './fixtures';

beforeEach(() => {
  prepareTestEnv();
});

describe('createCredential / updateCredential / deleteCredential', () => {
  it('stores the key encrypted, masks it and numbers default labels in order', () => {
    const { provider } = makePool({ keyCount: 0, keys: [] });
    const first = createCredential(provider.id, { apiKey: poolKeys(1)[0] });
    expect(first).toMatchObject({ label: 'Key 1', enabled: true, health: 'unknown', position: 0 });
    expect(first.maskedKey).toBe('sk-p…ghij');
    const second = createCredential(provider.id, { apiKey: poolKeys(2)[1], label: ' Team B ' });
    expect(second).toMatchObject({ label: 'Team B', position: 1 });

    const row = queryOne<{ key_enc: string }>(
      'SELECT key_enc FROM provider_credentials WHERE id = ?',
      [first.id],
    );
    expect(row?.key_enc).not.toContain(poolKeys(1)[0]);
    expect(open(row?.key_enc ?? '')).toBe(poolKeys(1)[0]);
    expect(JSON.stringify(first)).not.toContain(poolKeys(1)[0]);
  });

  it('refuses a duplicate key, an unknown provider and a full pool', () => {
    const { provider, keys } = makePool({ keyCount: 1 });
    expect(() => createCredential(provider.id, { apiKey: keys[0] })).toThrow(/already in the pool/);
    expect(() => createCredential('missing', { apiKey: 'sk-some-valid-key' })).toThrow(
      CredentialNotFoundError,
    );
    const full = makePool({ keyCount: 0, keys: [], name: 'full' });
    const filler = poolKeys(PROVIDER_CREDENTIALS_MAX, 'sk-fill');
    for (let start = 0; start < filler.length; start += 1000) {
      importCredentials(full.provider.id, { keys: filler.slice(start, start + 1000) });
    }
    expect(() => createCredential(full.provider.id, { apiKey: 'sk-one-key-too-many' })).toThrow(
      /limit of 2000/,
    );
  });

  it('patches label, enabled and priority, and resets health when the key is replaced', () => {
    const { provider, ids } = makePool({ keyCount: 3 });
    recordCredentialOutcome({
      credentialId: ids[1] as string,
      source: 'traffic',
      verdict: { kind: 'invalid', status: 401, message: 'upstream responded 401' },
    });
    expect(getCredential(provider.id, ids[1] as string)?.health).toBe('invalid');

    const renamed = updateCredential(provider.id, ids[1] as string, { label: 'Renamed', enabled: false });
    expect(renamed).toMatchObject({ label: 'Renamed', enabled: false, health: 'invalid' });

    const replaced = updateCredential(provider.id, ids[1] as string, { apiKey: 'sk-replacement-key-1' });
    expect(replaced).toMatchObject({ health: 'unknown', consecutiveFailures: 0, cooldownUntil: null });
    expect(() => updateCredential(provider.id, ids[1] as string, { apiKey: poolKeys(3)[2] })).toThrow(
      /already in the pool/,
    );

    const primary = updateCredential(provider.id, ids[2] as string, { makePrimary: true });
    expect(primary.position).toBeLessThan(0);
    expect(listCredentials(provider.id).data[0]?.id).toBe(ids[2]);
  });

  it('does not touch a credential through another provider', () => {
    const one = makePool({ keyCount: 1, name: 'one' });
    const other = makePool({ keyCount: 1, name: 'other', keys: poolKeys(1, 'sk-other') });
    const foreign = other.ids[0] as string;
    expect(getCredential(one.provider.id, foreign)).toBeNull();
    expect(() => updateCredential(one.provider.id, foreign, { enabled: false })).toThrow(
      CredentialNotFoundError,
    );
    expect(deleteCredential(one.provider.id, foreign)).toEqual({ deleted: false, batchId: null });
    expect(getCredential(other.provider.id, foreign)).not.toBeNull();
  });

  it('deleting a provider removes its pool', () => {
    const { provider, ids } = makePool({ keyCount: 2 });
    expect(deleteProvider(provider.id)).toBe(true);
    expect(queryOne('SELECT 1 FROM provider_credentials WHERE id = ?', [ids[0] as string])).toBeUndefined();
  });
});

describe('bulkCredentialAction', () => {
  it('enables, disables, resets and deletes within the provider only', () => {
    const { provider, ids } = makePool({ keyCount: 4 });
    const foreign = makePool({ keyCount: 1, name: 'other', keys: poolKeys(1, 'sk-other') }).ids[0];

    expect(bulkCredentialAction(provider.id, 'disable', [ids[0], ids[1], foreign])).toEqual({
      affected: 2,
      missing: [foreign],
    });
    expect(summarizeCredentials(provider.id)).toMatchObject({ total: 4, enabled: 2, disabled: 2 });
    expect(bulkCredentialAction(provider.id, 'enable', [ids[0]]).affected).toBe(1);
    expect(bulkCredentialAction(provider.id, 'delete', [ids[2], ids[3]]).affected).toBe(2);
    expect(summarizeCredentials(provider.id).total).toBe(2);
    expect(getCredential(provider.id, foreign as string)).toBeNull();
  });

  it('rejects unknown actions and oversized or empty id lists', () => {
    const { provider, ids } = makePool({ keyCount: 1 });
    expect(() => bulkCredentialAction(provider.id, 'explode', ids)).toThrow(CredentialValidationError);
    expect(() => bulkCredentialAction(provider.id, 'enable', [])).toThrow(/non-empty/);
    expect(() =>
      bulkCredentialAction(provider.id, 'enable', Array.from({ length: 501 }, (_, i) => `id-${i}`)),
    ).toThrow(/at most 500/);
  });
});

describe('importCredentials', () => {
  it('reports a dry run without writing anything', () => {
    const { provider } = makePool({ keyCount: 1 });
    const text = ['# keys', ...poolKeys(4, 'sk-new'), 'short', poolKeys(4, 'sk-new')[0]].join('\n');
    const report = importCredentials(provider.id, { text, dryRun: true });
    expect(report).toMatchObject({
      dryRun: true,
      candidates: 4,
      imported: 4,
      commentLines: 1,
      duplicateInFile: 1,
      invalidTotal: 1,
      credentialIds: [],
    });
    expect(summarizeCredentials(provider.id).total).toBe(1);
  });

  it('writes valid new keys atomically and skips those already in the pool', () => {
    const { provider, keys } = makePool({ keyCount: 2 });
    const incoming = [...keys, ...poolKeys(3, 'sk-brand')];
    const report = importCredentials(provider.id, { text: incoming.join('\r\n'), labelPrefix: 'Batch' });
    expect(report).toMatchObject({ imported: 3, alreadyInPool: 2, dryRun: false });
    expect(report.credentialIds).toHaveLength(3);
    expect(listCredentials(provider.id).data.map((entry) => entry.label)).toEqual([
      'Key 1',
      'Key 2',
      'Batch 1',
      'Batch 2',
      'Batch 3',
    ]);
  });

  it('keeps label numbers unique after keys were deleted', () => {
    const { provider, ids } = makePool({ keyCount: 3 });
    deleteCredential(provider.id, ids[0] as string);
    importCredentials(provider.id, { keys: poolKeys(1, 'sk-later') });
    const labels = listCredentials(provider.id).data.map((entry) => entry.label);
    expect(labels).toEqual(['Key 2', 'Key 3', 'Key 4']);
  });

  it('imports disabled keys on request and never echoes a key in the report', () => {
    const { provider } = makePool({ keyCount: 0, keys: [] });
    const text = [poolKeys(1, 'sk-quiet')[0], 'oops oops oops'].join('\n');
    const report = importCredentials(provider.id, { text, enabled: false });
    expect(summarizeCredentials(provider.id)).toMatchObject({ total: 1, enabled: 0 });
    expect(JSON.stringify(report)).not.toContain('sk-quiet');
    expect(JSON.stringify(report)).not.toContain('oops');
  });

  it('refuses input that is ambiguous or over a limit, writing nothing', () => {
    const { provider } = makePool({ keyCount: 0, keys: [] });
    expect(() => importCredentials(provider.id, {})).toThrow(/exactly one of text or keys/);
    expect(() => importCredentials(provider.id, { text: 'a', keys: ['b'] })).toThrow(/exactly one/);
    expect(() => importCredentials(provider.id, { keys: poolKeys(1001) })).toThrow(/at most 1000/);
    expect(() => importCredentials(provider.id, { text: poolKeys(1)[0], labelPrefix: 'x'.repeat(40) })).toThrow(
      /at most 32/,
    );
    expect(summarizeCredentials(provider.id).total).toBe(0);
  });

  it('imports 1000 keys quickly', () => {
    const { provider } = makePool({ keyCount: 0, keys: [] });
    const started = Date.now();
    const report = importCredentials(provider.id, { keys: poolKeys(1000, 'sk-bulk') });
    expect(report.imported).toBe(1000);
    expect(Date.now() - started).toBeLessThan(5_000);
  });
});

describe('listCredentials', () => {
  it('pages by keyset in priority order and filters by status and search', () => {
    const { provider, ids } = makePool({ keyCount: 7 });
    bulkCredentialAction(provider.id, 'disable', [ids[5], ids[6]]);

    const first = listCredentials(provider.id, { limit: 3 });
    expect(first.data.map((entry) => entry.id)).toEqual(ids.slice(0, 3));
    const second = listCredentials(provider.id, { limit: 3, cursor: first.nextCursor });
    expect(second.data.map((entry) => entry.id)).toEqual(ids.slice(3, 6));
    const last = listCredentials(provider.id, { limit: 3, cursor: second.nextCursor });
    expect(last.data.map((entry) => entry.id)).toEqual(ids.slice(6));
    expect(last.nextCursor).toBeNull();

    expect(listCredentials(provider.id, { status: 'disabled' }).data).toHaveLength(2);
    expect(listCredentials(provider.id, { status: 'enabled' }).data).toHaveLength(5);
    expect(listCredentials(provider.id, { search: 'Key 3' }).data.map((e) => e.id)).toEqual([ids[2]]);
  });

  it('treats LIKE wildcards in a search as literal text', () => {
    const { provider } = makePool({ keyCount: 3 });
    expect(listCredentials(provider.id, { search: '%' }).data).toHaveLength(0);
    expect(listCredentials(provider.id, { search: '_' }).data).toHaveLength(0);
  });

  it('lists problems and cooling keys and summarises the pool', () => {
    const { provider, ids } = makePool({ keyCount: 4 });
    const fail = (index: number, kind: 'invalid' | 'rate_limited'): void =>
      recordCredentialOutcome({
        credentialId: ids[index] as string,
        source: 'traffic',
        verdict: { kind, status: kind === 'invalid' ? 401 : 429, message: null },
      });
    fail(0, 'invalid');
    fail(1, 'rate_limited');
    bulkCredentialAction(provider.id, 'disable', [ids[3]]);

    expect(listCredentials(provider.id, { status: 'problem' }).data.map((e) => e.id)).toEqual([
      ids[0],
      ids[1],
    ]);
    expect(listCredentials(provider.id, { status: 'attention' }).data.map((e) => e.id)).toEqual([ids[0]]);
    expect(listCredentials(provider.id, { status: 'cooling' }).data).toHaveLength(2);
    expect(listCredentials(provider.id, { status: 'healthy' }).data.map((e) => e.id)).toEqual([ids[2]]);
    expect(summarizeCredentials(provider.id)).toEqual({
      total: 4,
      enabled: 3,
      available: 1,
      cooling: 2,
      attention: 1,
      disabled: 1,
    });
  });

  it('rejects a malformed limit, status or cursor', () => {
    const { provider } = makePool({ keyCount: 1 });
    expect(() => listCredentials(provider.id, { limit: 0 })).toThrow(/limit/);
    expect(() => listCredentials(provider.id, { limit: 501 })).toThrow(/limit/);
    expect(() => listCredentials(provider.id, { status: 'nope' })).toThrow(/status/);
    expect(() => listCredentials(provider.id, { cursor: 'not-a-cursor' })).toThrow(/cursor/);
  });
});

describe('providers x the pool', () => {
  it('summarises every pool in the provider listing', () => {
    makePool({ keyCount: 3, name: 'three' });
    const listed = listProviders();
    expect(listed[0]?.credentials).toMatchObject({ total: 3, enabled: 3, available: 3 });
    expect(listed[0]?.maskedKey).toBe('sk-p…ghij');
  });

  it('creates a provider with a legacy key, a short key included, as the first credential', () => {
    const created = createProvider({
      name: 'legacy',
      protocol: 'openai',
      baseUrl: 'https://legacy.test',
      apiKey: 'x',
    });
    expect(created.credentials.total).toBe(1);
    expect(created.maskedKey).toBe('••••');
  });

  it('replaces the only key in place and refuses to guess among several', () => {
    const single = makePool({ keyCount: 1, name: 'single' });
    updateProvider(single.provider.id, { apiKey: 'sk-replaced-in-place-1' });
    const listed = listCredentials(single.provider.id).data;
    expect(listed).toHaveLength(1);
    expect(listed[0]?.id).toBe(single.ids[0]);

    const several = makePool({ keyCount: 2, name: 'several', keys: poolKeys(2, 'sk-many') });
    expect(() => updateProvider(several.provider.id, { apiKey: 'sk-ambiguous-key-1' })).toThrow(
      /several keys/,
    );

    const empty = makePool({ keyCount: 0, keys: [], name: 'empty' });
    updateProvider(empty.provider.id, { apiKey: 'sk-first-key-value' });
    expect(listCredentials(empty.provider.id).data).toHaveLength(1);
  });

  it('validates the pool settings', () => {
    const { provider } = makePool({ keyCount: 1 });
    expect(updateProvider(provider.id, { keyStrategy: 'random', keyMaxAttempts: 7 })).toMatchObject({
      keyStrategy: 'random',
      keyMaxAttempts: 7,
    });
    expect(() => updateProvider(provider.id, { keyStrategy: 'sticky' })).toThrow(/keyStrategy/);
    expect(() => updateProvider(provider.id, { keyMaxAttempts: 0 })).toThrow(/keyMaxAttempts/);
    expect(() => updateProvider(provider.id, { keyMaxAttempts: 11 })).toThrow(/keyMaxAttempts/);
  });
});
