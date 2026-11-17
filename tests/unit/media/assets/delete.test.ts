import fs from 'node:fs';
import fsp from 'node:fs/promises';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { absolutePathFor } from '@/lib/media/assets/paths';
import { purgeExpiredAssets } from '@/lib/media/assets/purge';
import {
  deleteAssetFor,
  getAsset,
  getLiveAsset,
  sumUserBytes,
} from '@/lib/media/assets/repository';
import { readAssetBytes } from '@/lib/media/assets/serve';
import { storeAssetFromBytes, type StoreAssetInput } from '@/lib/media/assets/store';
import type { MediaAssetRow } from '@/lib/media/types';
import { prepareTestEnv } from '../../test-helpers';
import { adminCaller, memberCaller } from '../caller-fixtures';
import {
  DAY_MS,
  listFiles,
  makeAssetsRoot,
  NOW,
  pngOfLength,
  resetMediaEnv,
  setMediaEnv,
} from './fixtures';

/**
 * Explicit deletion reclaims the file at once (RW-3, AC-33). The grace period is kept only for
 * retention expiry, which has no user-driven loop to abuse.
 */

const OWNER = { userId: 'user-1', apiKeyId: null, isAdmin: false };
const OTHER_OWNER = { userId: 'user-2', apiKeyId: null, isAdmin: false };
const OWNER_BYTES = { owner: OWNER, origin: 'generated', now: NOW } as const;

function input(overrides: Partial<StoreAssetInput> = {}): StoreAssetInput {
  return { ...OWNER_BYTES, ...overrides };
}

async function storeImage(
  salt: number,
  overrides: Partial<StoreAssetInput> = {},
): Promise<MediaAssetRow> {
  const row = await storeAssetFromBytes(pngOfLength(500 + salt, salt), input(overrides));
  if (!row) throw new Error('fixture store was refused');
  return row;
}

function fileOf(row: MediaAssetRow): string {
  return absolutePathFor(row.storage_path);
}

describe('explicit asset deletion reclaims the file', () => {
  let assets: ReturnType<typeof makeAssetsRoot>;

  beforeEach(() => {
    prepareTestEnv();
    assets = makeAssetsRoot();
    setMediaEnv({ MEDIA_ASSETS_DIR: assets.root });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    resetMediaEnv();
    assets.dispose();
  });

  it('removes_the_file_and_the_accounted_bytes_of_a_single_reference_at_once', async () => {
    const row = await storeImage(1);
    expect(fs.existsSync(fileOf(row))).toBe(true);
    expect(sumUserBytes(OWNER, NOW)).toBe(row.bytes);

    expect(await deleteAssetFor(memberCaller(), row.id, NOW + 1)).toBe('deleted');

    expect(fs.existsSync(fileOf(row))).toBe(false);
    expect(sumUserBytes(OWNER, NOW + 1)).toBe(0);
    expect(getAsset(row.id)?.deleted_at).toBe(NOW + 1);
  });

  it('keeps_the_file_while_another_account_still_references_the_same_bytes', async () => {
    const mine = await storeImage(2);
    const theirs = await storeImage(2, { owner: OTHER_OWNER });
    expect(theirs.sha256).toBe(mine.sha256);

    expect(await deleteAssetFor(memberCaller(), mine.id, NOW + 1)).toBe('deleted');

    expect(fs.existsSync(fileOf(theirs))).toBe(true);
    expect(getLiveAsset(theirs.id, NOW + 1)).not.toBeNull();
    expect((await readAssetBytes(theirs, 10_000)).length).toBe(theirs.bytes);
  });

  it('keeps_the_file_for_a_sibling_row_that_is_inside_its_retention_grace_period', async () => {
    const live = await storeImage(3);
    const expired = await storeImage(3, { owner: OTHER_OWNER });
    await purgeExpiredAssets({ now: (expired.expires_at ?? 0) + 1 });
    expect(getAsset(expired.id)?.deleted_at).not.toBeNull();

    await deleteAssetFor(memberCaller(), live.id, NOW + 1);

    // The soft-deleted sibling is still inside its grace period and still needs the file.
    expect(fs.existsSync(fileOf(live))).toBe(true);
  });

  it('writes_the_same_bytes_again_after_a_delete_and_serves_them', async () => {
    const first = await storeImage(4);
    await deleteAssetFor(memberCaller(), first.id, NOW + 1);
    expect(fs.existsSync(fileOf(first))).toBe(false);

    const again = await storeImage(4, { now: NOW + 2 });

    expect(again.sha256).toBe(first.sha256);
    expect(again.id).not.toBe(first.id);
    expect(fs.existsSync(fileOf(again))).toBe(true);
    expect((await readAssetBytes(again, 10_000)).length).toBe(again.bytes);
  });

  it('still_answers_204_when_the_unlink_fails_and_lets_the_purge_clean_up_later', async () => {
    const row = await storeImage(5);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const unlink = vi
      .spyOn(fsp, 'unlink')
      .mockRejectedValueOnce(Object.assign(new Error('busy'), { code: 'EBUSY' }));

    expect(await deleteAssetFor(memberCaller(), row.id, NOW + 1)).toBe('deleted');

    expect(unlink).toHaveBeenCalledTimes(1);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0]?.[0])).toContain('could not remove');
    expect(fs.existsSync(fileOf(row))).toBe(true);
    expect(getAsset(row.id)?.deleted_at).toBe(NOW + 1);

    const report = await purgeExpiredAssets({ now: NOW + 1 + 7 * DAY_MS });
    expect(report).toMatchObject({ rowsRemoved: 1, filesRemoved: 1 });
    expect(fs.existsSync(fileOf(row))).toBe(false);
  });

  it('treats_a_file_that_is_already_gone_as_a_successful_delete', async () => {
    const row = await storeImage(6);
    fs.rmSync(fileOf(row));
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);

    expect(await deleteAssetFor(memberCaller(), row.id, NOW + 1)).toBe('deleted');

    expect(warn).not.toHaveBeenCalled();
  });

  it('never_loses_the_file_when_a_delete_races_a_store_of_the_same_bytes', async () => {
    const row = await storeImage(7);

    const [outcome, stored] = await Promise.all([
      deleteAssetFor(memberCaller(), row.id, NOW + 1),
      storeAssetFromBytes(pngOfLength(507, 7), input({ owner: OTHER_OWNER, now: NOW + 1 })),
    ]);

    expect(outcome).toBe('deleted');
    if (!stored) throw new Error('the racing store was refused');
    expect(fs.existsSync(fileOf(stored))).toBe(true);
    expect(getLiveAsset(stored.id, NOW + 1)).not.toBeNull();
    expect((await readAssetBytes(stored, 10_000)).length).toBe(stored.bytes);
  });

  it('lets_an_administrator_free_the_file_of_a_members_asset_too', async () => {
    const row = await storeImage(8);

    expect(await deleteAssetFor(adminCaller(), row.id, NOW + 1)).toBe('deleted');

    expect(fs.existsSync(fileOf(row))).toBe(false);
  });

  it('keeps_the_grace_period_for_retention_expiry_only', async () => {
    const row = await storeImage(9);
    const expiredAt = (row.expires_at ?? 0) + 1;

    const report = await purgeExpiredAssets({ now: expiredAt });

    expect(report).toEqual({ softDeleted: 1, rowsRemoved: 0, filesRemoved: 0, bytesFreed: 0 });
    expect(fs.existsSync(fileOf(row))).toBe(true);
  });

  it('does_not_grow_the_disk_over_an_ingest_then_delete_loop', async () => {
    for (let round = 0; round < 5; round += 1) {
      const row = await storeImage(10 + round, { now: NOW + round });
      expect(await deleteAssetFor(memberCaller(), row.id, NOW + round)).toBe('deleted');
    }

    expect(listFiles(assets.root)).toEqual([]);
    expect(sumUserBytes(OWNER, NOW + 5)).toBe(0);
  });
});
