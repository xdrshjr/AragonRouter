import fs from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { execute, queryAll, queryOne } from '@/lib/db';
import {
  ACCOUNT_REFERENCES,
  INLINE_RECLAIM_ASSET_LIMIT,
  ORPHAN_SWEEP_BATCH,
  listOrphanAccountIds,
  reclaimAccountMedia,
  sweepOrphanedAccounts,
} from '@/lib/media/assets/orphans';
import { absolutePathFor } from '@/lib/media/assets/paths';
import { purgeExpiredAssets } from '@/lib/media/assets/purge';
import { getAsset, getLiveAsset } from '@/lib/media/assets/repository';
import { storeAssetFromBytes } from '@/lib/media/assets/store';
import { getJob } from '@/lib/media/jobs/repository';
import type { MediaAssetRow } from '@/lib/media/types';
import { createUser } from '@/lib/users';
import { createMemberUser, prepareTestEnv, TEST_MEMBER_PASSWORD } from '../../test-helpers';
import { seedJob, seedProvider } from '../caller-fixtures';
import {
  DAY_MS,
  makeAssetsRoot,
  NOW,
  pngOfLength,
  resetMediaEnv,
  seedAsset,
  setMediaEnv,
} from './fixtures';

/** AC-40 (RT-2): what the media plane does with the data of an account that is gone. */

let assets: ReturnType<typeof makeAssetsRoot>;
let providerId: string;

beforeEach(() => {
  prepareTestEnv();
  assets = makeAssetsRoot();
  setMediaEnv({ MEDIA_ASSETS_DIR: assets.root });
  providerId = seedProvider('ai_video');
  // The sweep refuses to run on an empty users table, so every test has one account.
  createMemberUser('bystander');
});

afterEach(() => {
  vi.restoreAllMocks();
  resetMediaEnv();
  assets.dispose();
});

async function storeFor(userId: string, salt: number): Promise<MediaAssetRow> {
  const owner = { userId, apiKeyId: null, isAdmin: false };
  const row = await storeAssetFromBytes(pngOfLength(500 + salt, salt), {
    owner,
    origin: 'generated',
    now: NOW,
  });
  if (!row) throw new Error('fixture store was refused');
  return row;
}

function fileExists(row: MediaAssetRow): boolean {
  return fs.existsSync(absolutePathFor(row.storage_path));
}

function seedQuota(scopeType: 'user' | 'key', scopeId: string): void {
  execute(
    `INSERT INTO capability_quotas (scope_type, scope_id, capability_id, daily_limit, updated_at)
     VALUES (?, ?, 'ai_image', 5, ?)`,
    [scopeType, scopeId, NOW],
  );
}

function quotaRowsOf(scopeId: string): number {
  return queryAll('SELECT 1 FROM capability_quotas WHERE scope_id = ?', [scopeId]).length;
}

describe('reclaiming an account in "now" mode (the administrator deleted it)', () => {
  it('removes_the_single_reference_file_at_once', async () => {
    const row = await storeFor('ghost', 1);
    expect(fileExists(row)).toBe(true);

    const report = await reclaimAccountMedia('ghost', { mode: 'now', now: NOW });

    expect(fileExists(row)).toBe(false);
    expect(getLiveAsset(row.id, NOW)).toBeNull();
    expect(report).toMatchObject({ assets: 1, filesRemoved: 1, bytesFreed: row.bytes });
  });

  it('keeps_a_file_that_another_account_still_references', async () => {
    const keeper = createMemberUser('keeper');
    const mine = await storeFor('ghost', 2);
    const theirs = await storeFor(keeper.id, 2);
    expect(theirs.sha256).toBe(mine.sha256);

    const report = await reclaimAccountMedia('ghost', { mode: 'now', now: NOW });

    expect(fileExists(theirs)).toBe(true);
    expect(getLiveAsset(theirs.id, NOW)).not.toBeNull();
    expect(report.filesRemoved).toBe(0);
  });

  it('cancels_live_jobs_then_deletes_every_job_row_of_the_account', async () => {
    const live = seedJob(providerId, { userId: 'ghost', status: 'running' });
    const done = seedJob(providerId, { userId: 'ghost', status: 'succeeded' });
    const other = seedJob(providerId, { userId: 'bystander', status: 'running' });

    const report = await reclaimAccountMedia('ghost', { mode: 'now', now: NOW });

    expect(getJob(live)).toBeUndefined();
    expect(getJob(done)).toBeUndefined();
    expect(getJob(other)?.status).toBe('running');
    expect(report).toMatchObject({ jobsCancelled: 1, jobsDeleted: 2 });
  });

  it('clears_the_quota_rows_of_the_account_and_of_the_keys_it_owned', async () => {
    execute(
      `INSERT INTO api_keys (id, name, key_hash, key_prefix, created_at, owner_user_id)
       VALUES ('key-ghost', 'ghost key', 'h', 'ar-xxxx', ?, 'ghost')`,
      [NOW],
    );
    seedQuota('user', 'ghost');
    seedQuota('key', 'key-ghost');
    seedQuota('user', 'bystander');

    const report = await reclaimAccountMedia('ghost', { mode: 'now', now: NOW });

    expect(quotaRowsOf('ghost')).toBe(0);
    expect(quotaRowsOf('key-ghost')).toBe(0);
    expect(quotaRowsOf('bystander')).toBe(1);
    expect(report.quotaRows).toBe(2);
  });

  it('leaves_the_data_of_other_accounts_untouched', async () => {
    const bystander = createMemberUser('bystander');
    const kept = await storeFor(bystander.id, 9);
    await storeFor('ghost', 3);

    await reclaimAccountMedia('ghost', { mode: 'now', now: NOW });

    expect(fileExists(kept)).toBe(true);
    expect(getLiveAsset(kept.id, NOW)).not.toBeNull();
  });

  it('handles_at_most_the_inline_limit_and_reports_the_remainder_as_deferred', async () => {
    for (let index = 0; index < INLINE_RECLAIM_ASSET_LIMIT + 3; index += 1) {
      seedAsset({ user_id: 'ghost' });
    }

    const report = await reclaimAccountMedia('ghost', { mode: 'now', now: NOW });

    expect(report.assets).toBe(INLINE_RECLAIM_ASSET_LIMIT);
    expect(report.deferred).toBe(3);
    expect(listOrphanAccountIds(10)).toEqual(['ghost']);

    await sweepOrphanedAccounts(NOW);
    expect(listOrphanAccountIds(10)).toEqual([]);
  });
});

describe('reclaiming an account in "grace" mode (the hourly sweep)', () => {
  it('soft_deletes_the_rows_but_keeps_the_file_until_the_purge_grace_period_is_over', async () => {
    const row = await storeFor('ghost', 4);

    await reclaimAccountMedia('ghost', { mode: 'grace', now: NOW });

    expect(getAsset(row.id)?.deleted_at).toBe(NOW);
    expect(fileExists(row)).toBe(true);

    await purgeExpiredAssets({ now: NOW + 1 * DAY_MS });
    expect(fileExists(row)).toBe(true);
    await purgeExpiredAssets({ now: NOW + 30 * DAY_MS });
    expect(fileExists(row)).toBe(false);
  });

  it('cancels_live_jobs_but_leaves_finished_job_rows_to_their_retention', async () => {
    const live = seedJob(providerId, { userId: 'ghost', status: 'queued' });
    const done = seedJob(providerId, { userId: 'ghost', status: 'failed' });

    const report = await reclaimAccountMedia('ghost', { mode: 'grace', now: NOW });

    expect(getJob(live)?.status).toBe('cancelled');
    expect(getJob(done)?.status).toBe('failed');
    expect(report.jobsDeleted).toBe(0);
  });
});

describe('the hourly sweep of orphaned accounts', () => {
  it('finds_accounts_left_over_from_earlier_deletions_and_reclaims_them', async () => {
    const row = await storeFor('ghost', 5);
    seedQuota('user', 'ghost');
    seedJob(providerId, { userId: 'ghost2', status: 'running' });
    expect(listOrphanAccountIds(10).sort()).toEqual(['ghost', 'ghost2']);

    const report = await sweepOrphanedAccounts(NOW);

    expect(report.assets).toBe(1);
    expect(getAsset(row.id)?.deleted_at).toBe(NOW);
    expect(listOrphanAccountIds(10)).toEqual([]);
  });

  it('is_a_no_op_the_second_time_even_with_terminal_job_rows_left_behind', async () => {
    seedJob(providerId, { userId: 'ghost', status: 'succeeded' });
    await storeFor('ghost', 6);

    const first = await sweepOrphanedAccounts(NOW);
    const second = await sweepOrphanedAccounts(NOW + 1);

    expect(first.assets).toBe(1);
    expect(second).toEqual({
      assets: 0, filesRemoved: 0, bytesFreed: 0, jobsCancelled: 0, jobsDeleted: 0,
      quotaRows: 0, deferred: 0,
    });
    expect(listOrphanAccountIds(10)).toEqual([]);
  });

  it('does_not_list_an_account_whose_only_trace_is_a_finished_job_row', () => {
    seedJob(providerId, { userId: 'ghost', status: 'failed' });
    expect(listOrphanAccountIds(10)).toEqual([]);
  });

  it('works_through_more_orphans_than_one_batch_without_starving_the_rest', async () => {
    const total = ORPHAN_SWEEP_BATCH + 5;
    for (let index = 0; index < total; index += 1) {
      const userId = `ghost-${String(index).padStart(3, '0')}`;
      seedAsset({ user_id: userId });
      seedJob(providerId, { userId, status: 'succeeded' });
    }

    await sweepOrphanedAccounts(NOW);
    expect(listOrphanAccountIds(100)).toHaveLength(5);
    await sweepOrphanedAccounts(NOW + 1);
    expect(listOrphanAccountIds(100)).toEqual([]);
    const live = queryOne<{ total: number }>(
      'SELECT COUNT(*) AS total FROM media_assets WHERE deleted_at IS NULL',
    );
    expect(live?.total).toBe(0);
  });

  it('does_nothing_at_all_when_the_users_table_is_empty', async () => {
    const row = seedAsset({ user_id: 'ghost' });
    execute('DELETE FROM users');

    const report = await sweepOrphanedAccounts(NOW);

    expect(report.assets).toBe(0);
    expect(getAsset(row.id)?.deleted_at).toBeNull();
  });

  it('carries_on_with_the_other_accounts_when_one_of_them_fails', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const bad = seedAsset({ user_id: 'ghost-a' });
    const good = seedAsset({ user_id: 'ghost-b' });
    execute(
      `CREATE TRIGGER fail_bad_account BEFORE UPDATE ON media_assets
       WHEN NEW.user_id = 'ghost-a' BEGIN SELECT RAISE(ABORT, 'reclaim blocked'); END`,
    );

    await sweepOrphanedAccounts(NOW);

    expect(getAsset(bad.id)?.deleted_at).toBeNull();
    expect(getAsset(good.id)?.deleted_at).toBe(NOW);
    expect(warn).toHaveBeenCalled();
    execute('DROP TRIGGER fail_bad_account');
    await sweepOrphanedAccounts(NOW + 1);
    expect(getAsset(bad.id)?.deleted_at).toBe(NOW + 1);
  });

  it('never_selects_a_real_account_as_an_orphan', async () => {
    const member = createUser({
      username: 'real-member',
      password: TEST_MEMBER_PASSWORD,
      role: 'member',
      displayName: 'Real',
    });
    const row = seedAsset({ user_id: member.id });
    seedQuota('user', member.id);

    await sweepOrphanedAccounts(NOW);

    expect(getAsset(row.id)?.deleted_at).toBeNull();
    expect(quotaRowsOf(member.id)).toBe(1);
  });
});

describe('every table that stores an account id has a deletion disposition (L-19)', () => {
  const ACCOUNT_COLUMNS = ['user_id', 'owner_user_id'];

  it('registers_every_table_holding_user_id_or_owner_user_id', () => {
    const tables = queryAll<{ name: string }>(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'",
    ).map((row) => row.name);
    const holders: string[] = [];
    for (const table of tables) {
      const columns = queryAll<{ name: string }>(`PRAGMA table_info(${table})`).map((c) => c.name);
      if (columns.some((column) => ACCOUNT_COLUMNS.includes(column))) holders.push(table);
    }
    const registered = new Set(ACCOUNT_REFERENCES.map((reference) => reference.table));
    const missing = holders.filter((table) => !registered.has(table));
    expect(missing).toEqual([]);
  });

  it('registers_the_per_account_quota_scope_and_the_core_tables', () => {
    const keyed = ACCOUNT_REFERENCES.map((reference) => `${reference.table}.${reference.column}`);
    for (const required of [
      'user_sessions.user_id',
      'api_keys.owner_user_id',
      'request_logs.user_id',
      'media_assets.user_id',
      'media_jobs.user_id',
      'capability_quotas.scope_id',
    ]) {
      expect(keyed).toContain(required);
    }
  });

  it('points_every_registered_column_at_a_column_that_exists', () => {
    for (const reference of ACCOUNT_REFERENCES) {
      const columns = queryAll<{ name: string }>(`PRAGMA table_info(${reference.table})`).map(
        (column) => column.name,
      );
      expect(columns, reference.table).toContain(reference.column);
    }
  });
});
