import { beforeEach, describe, expect, it } from 'vitest';
import { execute, queryAll } from '@/lib/db';
import type { CredentialPublic } from '@/lib/types';
import {
  PROVIDER_CREDENTIALS_MAX,
  TRASH_TTL_MS,
  createCredential,
  deleteCredential,
  listCredentials,
  restoreCredentials,
  runBulkAction,
} from '@/lib/provider-credentials';
import { prepareTestEnv } from '../test-helpers';
import { makePool } from './fixtures';

/**
 * The recycle bin behind "Undo" (AC-2 / AC-3 / AC-4 / AC-16 / AC-17).
 *
 * A delete is sent at once and is final for every listing; what makes it recoverable is
 * the snapshot `pushTrash` writes in the same transaction. These cases drive the real
 * database (`:memory:`) and the real entry points.
 */

interface TrashRecord {
  id: string;
  batch_id: string;
  label: string;
  key_enc: string;
  key_hint: string;
  key_fingerprint: string;
  payload: string;
  deleted_by: string;
  expires_at: number;
}

function trashOf(id: string): TrashRecord[] {
  return queryAll<TrashRecord>('SELECT * FROM credential_trash WHERE id = ?', [id]);
}

function trashCount(): number {
  return queryAll<{ total: number }>('SELECT COUNT(*) AS total FROM credential_trash')[0]?.total ?? 0;
}

/** Put a row back the way a failed undo leaves it: the snapshot is still in the bin. */
function reinsertDeletedRow(id: string): void {
  const [snapshot] = trashOf(id);
  if (!snapshot) throw new Error('no snapshot to reinsert');
  const payload = JSON.parse(snapshot.payload) as Record<string, unknown>;
  execute(
    `INSERT INTO provider_credentials
       (id, provider_id, label, key_enc, key_hint, key_fingerprint, enabled, position, health,
        consecutive_failures, success_count, failure_count, created_at, updated_at,
        patrol_invalid_streak)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, 0, ?, ?, 0)`,
    [
      id,
      String(payload.provider_id),
      snapshot.label,
      snapshot.key_enc,
      snapshot.key_hint,
      snapshot.key_fingerprint,
      Number(payload.enabled ?? 1),
      Number(payload.position ?? 0),
      String(payload.health ?? 'unknown'),
      Number(payload.created_at ?? 1),
      Number(payload.updated_at ?? 1),
    ],
  );
}

beforeEach(() => {
  prepareTestEnv();
});

describe('a delete keeps what the undo needs', () => {
  it('writes one snapshot with real ciphertext columns and a payload without them', () => {
    const { provider, ids } = makePool({ keyCount: 2 });
    const id = ids[0] as string;
    const result = deleteCredential(provider.id, id);

    expect(result).toMatchObject({ deleted: true });
    expect(result.batchId).toEqual(expect.any(String));
    // Gone from every listing, immediately.
    expect(listCredentials(provider.id).data.map((row) => row.id)).toEqual([ids[1]]);

    const [snapshot] = trashOf(id);
    expect(snapshot).toBeDefined();
    expect(snapshot).toMatchObject({
      batch_id: result.batchId,
      label: 'Key 1',
      deleted_by: 'system:unknown',
    });
    // The two key columns are real columns, so scripts/rotate-encryption-key.mjs sees them.
    expect(snapshot?.key_enc).toEqual(expect.any(String));
    expect(snapshot?.key_enc.length).toBeGreaterThan(16);
    expect(snapshot?.key_fingerprint).toMatch(/^[0-9a-f]{64}$/);
    expect(snapshot?.key_hint).toBe('sk-p…ghij');
    const payload = JSON.parse(snapshot?.payload ?? '{}') as Record<string, unknown>;
    expect(payload).not.toHaveProperty('key_enc');
    expect(payload).not.toHaveProperty('key_fingerprint');
    expect(payload).toMatchObject({ label: 'Key 1' });
    expect(snapshot?.expires_at).toBeGreaterThan(Date.now() + TRASH_TTL_MS - 60_000);
  });

  it('restores every field the listing shows, at the same priority', () => {
    const { provider, ids } = makePool({ keyCount: 3 });
    const before = listCredentials(provider.id).data;
    const target = before[1] as CredentialPublic;
    const { batchId } = deleteCredential(provider.id, target.id);

    const report = restoreCredentials(provider.id, { batchId });
    expect(report).toEqual({ restored: 1, failed: [] });

    const after = listCredentials(provider.id).data;
    expect(after.map((row) => row.id)).toEqual(before.map((row) => row.id));
    expect(after[1]).toMatchObject({
      id: target.id,
      label: target.label,
      maskedKey: target.maskedKey,
      position: target.position,
      enabled: target.enabled,
      health: target.health,
      createdAt: target.createdAt,
    });
    expect(trashCount()).toBe(0);
    expect(ids).toHaveLength(3);
  });

  it('restores a whole delete by its batch id', () => {
    const { provider, ids } = makePool({ keyCount: 4 });
    const doomed = ids.slice(0, 3);
    const result = runBulkAction(provider.id, { action: 'delete', ids: doomed });

    expect(result).toMatchObject({ affected: 3, missing: [] });
    expect(result.batchId).toEqual(expect.any(String));
    expect(trashCount()).toBe(3);

    const report = restoreCredentials(provider.id, { batchId: result.batchId });
    expect(report.restored).toBe(3);
    expect(listCredentials(provider.id).data).toHaveLength(4);
  });

  it('writes no snapshot when the hard delete fails (AC-2)', () => {
    const { provider, ids } = makePool({ keyCount: 2 });
    const id = ids[0] as string;
    // The snapshot and the delete share one transaction, so a failing DELETE must take the
    // snapshot with it - otherwise the pool would hold a key that is never coming back.
    execute(
      'CREATE TRIGGER refuse_delete BEFORE DELETE ON provider_credentials\n' +
        "BEGIN SELECT RAISE(ABORT, 'delete refused'); END",
    );
    try {
      expect(() => deleteCredential(provider.id, id)).toThrow(/delete refused/);
    } finally {
      execute('DROP TRIGGER refuse_delete');
    }
    expect(trashCount()).toBe(0);
    expect(listCredentials(provider.id).data.map((row) => row.id)).toEqual(ids);
  });

  it('reports an already-deleted id as missing and leaves the bin alone', () => {
    const { provider, ids } = makePool({ keyCount: 2 });
    deleteCredential(provider.id, ids[0] as string);
    const again = runBulkAction(provider.id, { action: 'delete', ids: [ids[0] as string] });
    expect(again).toMatchObject({ affected: 0, missing: [ids[0]] });
    expect(trashCount()).toBe(1);
  });
});

describe('what a restore refuses', () => {
  it('reports an expired snapshot as expired and purges it (AC-16)', () => {
    const { provider, ids } = makePool({ keyCount: 1 });
    const id = ids[0] as string;
    const { batchId } = deleteCredential(provider.id, id);
    execute('UPDATE credential_trash SET expires_at = ? WHERE id = ?', [Date.now() - 1, id]);

    const report = restoreCredentials(provider.id, { batchId });
    expect(report).toEqual({ restored: 0, failed: [{ id, reason: 'expired' }] });
    expect(trashCount()).toBe(0);
  });

  it('purges the expired rows of other snapshots while it restores (AC-16)', () => {
    const { provider, ids } = makePool({ keyCount: 2 });
    const stale = deleteCredential(provider.id, ids[0] as string);
    const live = deleteCredential(provider.id, ids[1] as string);
    execute('UPDATE credential_trash SET expires_at = ? WHERE id = ?', [
      Date.now() - 1,
      ids[0] as string,
    ]);

    const report = restoreCredentials(provider.id, { batchId: live.batchId });
    expect(report.restored).toBe(1);
    // The stale one is gone without anything deleting a key: the restore swept it up.
    expect(trashOf(ids[0] as string)).toHaveLength(0);
    expect(stale.deleted).toBe(true);
  });

  it('refuses a key that is already back in the pool', () => {
    const { provider, keys, ids } = makePool({ keyCount: 1 });
    const { batchId } = deleteCredential(provider.id, ids[0] as string);
    // The operator pasted the same key again while the toast was still on screen.
    createCredential(provider.id, { apiKey: keys[0] as string, label: 'Re-added' });

    const report = restoreCredentials(provider.id, { batchId });
    expect(report).toMatchObject({
      restored: 0,
      failed: [{ id: ids[0], reason: 'already_present' }],
    });
  });

  it('refuses to overflow a full pool', () => {
    const { provider, ids } = makePool({ keyCount: 2 });
    // Fill the pool exactly, without 2000 create calls.
    execute(
      `INSERT INTO provider_credentials
         (id, provider_id, label, key_enc, key_hint, key_fingerprint, enabled, position,
          health, consecutive_failures, success_count, failure_count, created_at, updated_at,
          patrol_invalid_streak)
       WITH RECURSIVE seq(n) AS (SELECT 0 UNION ALL SELECT n + 1 FROM seq WHERE n < ?)
       SELECT 'filler-' || n, ?, 'filler ' || n, 'x', '••••', 'filler-fp-' || n, 1, 100 + n,
              'ok', 0, 0, 0, 1, 1, 0 FROM seq`,
      [PROVIDER_CREDENTIALS_MAX - 3, provider.id],
    );
    const { batchId } = deleteCredential(provider.id, ids[0] as string);
    // One slot is free again; a new key takes it.
    createCredential(provider.id, { apiKey: 'sk-late-arrival-0001-abcdefghij' });

    const report = restoreCredentials(provider.id, { batchId });
    expect(report).toMatchObject({ restored: 0, failed: [{ reason: 'pool_full' }] });
  });

  it('reports a damaged snapshot as corrupt without failing its neighbours', () => {
    const { provider, ids } = makePool({ keyCount: 2 });
    const result = runBulkAction(provider.id, { action: 'delete', ids });
    execute('UPDATE credential_trash SET payload = ? WHERE id = ?', ['not json', ids[0] as string]);

    const report = restoreCredentials(provider.id, { batchId: result.batchId });
    expect(report.restored).toBe(1);
    expect(report.failed).toEqual([{ id: ids[0], reason: 'corrupt' }]);
  });

  it('reports an unknown id as not_found', () => {
    const { provider } = makePool({ keyCount: 1 });
    const report = restoreCredentials(provider.id, { ids: ['never-existed'] });
    expect(report).toEqual({ restored: 0, failed: [{ id: 'never-existed', reason: 'not_found' }] });
  });

  it('never touches another provider’s trash', () => {
    const one = makePool({ keyCount: 1, name: 'one' });
    const other = makePool({ keyCount: 1, name: 'other' });
    const { batchId } = deleteCredential(one.provider.id, one.ids[0] as string);

    const report = restoreCredentials(other.provider.id, { batchId });
    expect(report).toEqual({ restored: 0, failed: [] });
    expect(listCredentials(other.provider.id).data).toHaveLength(1);
  });
});

describe('a second delete of the same id (AC-17)', () => {
  it('does not hit the primary key of the bin and keeps one snapshot', () => {
    const { provider, ids } = makePool({ keyCount: 1 });
    const id = ids[0] as string;
    const first = deleteCredential(provider.id, id);
    // The reachable shape of "delete → undo failed → delete again": the row is back in the
    // pool while its old snapshot is still in the bin.
    reinsertDeletedRow(id);

    const second = deleteCredential(provider.id, id);
    expect(second.deleted).toBe(true);
    expect(second.batchId).not.toBe(first.batchId);
    const snapshots = trashOf(id);
    expect(snapshots).toHaveLength(1);
    expect(snapshots[0]?.batch_id).toBe(second.batchId);
    expect(listCredentials(provider.id).data).toHaveLength(0);
  });
});
