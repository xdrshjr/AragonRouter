import fs from 'node:fs';
import fsp from 'node:fs/promises';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { absolutePathFor } from '@/lib/media/assets/paths';
import { purgeExpiredAssets } from '@/lib/media/assets/purge';
import {
  countRowsForSha,
  getAsset,
  getLiveAsset,
  softDeleteAsset,
} from '@/lib/media/assets/repository';
import { readAssetBytes } from '@/lib/media/assets/serve';
import { storeAssetFromBytes, type StoreAssetInput } from '@/lib/media/assets/store';
import type { MediaAssetRow } from '@/lib/media/types';
import { prepareTestEnv } from '../../test-helpers';
import {
  DAY_MS,
  listFiles,
  makeAssetsRoot,
  NOW,
  pngOfLength,
  resetMediaEnv,
  setMediaEnv,
} from './fixtures';

const GRACE_MS = 7 * DAY_MS;

function input(overrides: Partial<StoreAssetInput> = {}): StoreAssetInput {
  return {
    owner: { userId: 'user-1', apiKeyId: null, isAdmin: false },
    origin: 'generated',
    now: NOW,
    ...overrides,
  };
}

async function storeImage(salt: number, overrides: Partial<StoreAssetInput> = {}) {
  const row = await storeAssetFromBytes(pngOfLength(500 + salt, salt), input(overrides));
  if (!row) throw new Error('fixture store was refused');
  return row;
}

function fileOf(row: MediaAssetRow): string {
  return absolutePathFor(row.storage_path);
}

describe('purgeExpiredAssets', () => {
  let assets: ReturnType<typeof makeAssetsRoot>;

  beforeEach(() => {
    prepareTestEnv();
    assets = makeAssetsRoot();
    setMediaEnv({ MEDIA_ASSETS_DIR: assets.root });
  });

  afterEach(() => {
    resetMediaEnv();
    assets.dispose();
  });

  it('soft_deletes_an_expired_row_and_keeps_its_file_during_the_grace_period', async () => {
    const row = await storeImage(1);
    const purgeAt = (row.expires_at ?? 0) + 1;
    const report = await purgeExpiredAssets({ now: purgeAt });
    expect(report).toEqual({ softDeleted: 1, rowsRemoved: 0, filesRemoved: 0, bytesFreed: 0 });
    expect(getAsset(row.id)?.deleted_at).toBe(purgeAt);
    expect(fs.existsSync(fileOf(row))).toBe(true);
  });

  it('leaves_rows_without_an_expiry_and_rows_not_yet_due_alone', async () => {
    setMediaEnv({ MEDIA_ASSET_RETENTION_DAYS: '0' });
    const forever = await storeImage(2);
    setMediaEnv({ MEDIA_ASSET_RETENTION_DAYS: '30' });
    const notDue = await storeImage(3);
    const report = await purgeExpiredAssets({ now: NOW + 29 * DAY_MS });
    expect(report).toEqual({ softDeleted: 0, rowsRemoved: 0, filesRemoved: 0, bytesFreed: 0 });
    expect(getLiveAsset(forever.id, NOW + 29 * DAY_MS)).not.toBeNull();
    expect(getLiveAsset(notDue.id, NOW + 29 * DAY_MS)).not.toBeNull();
  });

  it('removes_the_row_and_file_only_once_the_grace_period_has_fully_passed', async () => {
    const row = await storeImage(4);
    softDeleteAsset(row.id, NOW);
    const early = await purgeExpiredAssets({ now: NOW + GRACE_MS - 1 });
    expect(early).toEqual({ softDeleted: 0, rowsRemoved: 0, filesRemoved: 0, bytesFreed: 0 });
    expect(getAsset(row.id)).not.toBeNull();
    expect(fs.existsSync(fileOf(row))).toBe(true);

    const due = await purgeExpiredAssets({ now: NOW + GRACE_MS });
    expect(due).toEqual({
      softDeleted: 0,
      rowsRemoved: 1,
      filesRemoved: 1,
      bytesFreed: row.bytes,
    });
    expect(getAsset(row.id)).toBeNull();
    expect(fs.existsSync(fileOf(row))).toBe(false);
  });

  it('honours_a_zero_day_grace_period_in_the_same_run', async () => {
    setMediaEnv({ MEDIA_PURGE_GRACE_DAYS: '0' });
    const row = await storeImage(5);
    const report = await purgeExpiredAssets({ now: (row.expires_at ?? 0) + 1 });
    expect(report).toMatchObject({ softDeleted: 1, rowsRemoved: 1, filesRemoved: 1 });
    expect(fs.existsSync(fileOf(row))).toBe(false);
  });

  describe('files shared by several rows (L-17)', () => {
    it('keeps_the_file_and_the_other_row_readable_when_one_row_is_purged', async () => {
      const bytes = pngOfLength(900, 9);
      const first = await storeAssetFromBytes(bytes, input());
      const second = await storeAssetFromBytes(
        bytes,
        input({ owner: { userId: 'user-2', apiKeyId: null, isAdmin: false } }),
      );
      if (!first || !second) throw new Error('fixture store was refused');
      softDeleteAsset(first.id, NOW);

      const report = await purgeExpiredAssets({ now: NOW + GRACE_MS });
      expect(report).toEqual({ softDeleted: 0, rowsRemoved: 1, filesRemoved: 0, bytesFreed: 0 });
      expect(getAsset(first.id)).toBeNull();
      expect(getLiveAsset(second.id, NOW)).not.toBeNull();
      expect(Buffer.from(await readAssetBytes(second, 10_000))).toEqual(Buffer.from(bytes));
    });

    it('keeps_the_file_while_a_sibling_row_is_inside_its_grace_period', async () => {
      const bytes = pngOfLength(900, 10);
      const first = await storeAssetFromBytes(bytes, input());
      const second = await storeAssetFromBytes(bytes, input());
      if (!first || !second) throw new Error('fixture store was refused');
      softDeleteAsset(first.id, NOW);
      softDeleteAsset(second.id, NOW + 5 * DAY_MS);

      const firstPass = await purgeExpiredAssets({ now: NOW + GRACE_MS });
      expect(firstPass).toMatchObject({ rowsRemoved: 1, filesRemoved: 0 });
      expect(fs.existsSync(fileOf(first))).toBe(true);

      const secondPass = await purgeExpiredAssets({ now: NOW + 5 * DAY_MS + GRACE_MS });
      expect(secondPass).toMatchObject({ rowsRemoved: 1, filesRemoved: 1 });
      expect(fs.existsSync(fileOf(first))).toBe(false);
    });
  });

  describe('report', () => {
    const PURGE_AT = NOW + 30 * DAY_MS + 1;

    /**
     * One row about to expire, two rows of the same content of which one is long deleted
     * and one never expires, and one long-deleted row alone with its file.
     */
    async function seedMixedScenario(): Promise<{ lone: MediaAssetRow }> {
      await storeImage(20);
      const sharedBytes = pngOfLength(700, 21);
      const sharedOld = await storeAssetFromBytes(sharedBytes, input());
      setMediaEnv({ MEDIA_ASSET_RETENTION_DAYS: '0' });
      await storeAssetFromBytes(sharedBytes, input());
      setMediaEnv({ MEDIA_ASSET_RETENTION_DAYS: '30' });
      const lone = await storeImage(22);
      if (!sharedOld) throw new Error('fixture store was refused');
      softDeleteAsset(sharedOld.id, NOW);
      softDeleteAsset(lone.id, NOW);
      return { lone };
    }

    it('keeps_soft_deleted_rows_removed_and_files_unlinked_as_separate_counters', async () => {
      const { lone } = await seedMixedScenario();
      const report = await purgeExpiredAssets({ now: PURGE_AT });
      expect(report).toEqual({
        softDeleted: 1,
        rowsRemoved: 2,
        filesRemoved: 1,
        bytesFreed: lone.bytes,
      });
    });

    it('counts_without_changing_anything_on_a_dry_run', async () => {
      const { lone } = await seedMixedScenario();
      const before = listFiles(assets.root);
      const dry = await purgeExpiredAssets({ now: PURGE_AT, dryRun: true });
      expect(listFiles(assets.root)).toEqual(before);
      expect(getAsset(lone.id)).not.toBeNull();
      expect(countRowsForSha(lone.sha256)).toBe(1);
      const real = await purgeExpiredAssets({ now: PURGE_AT });
      expect(dry).toEqual(real);
    });
  });

  it('counts_the_row_but_not_a_file_that_is_already_gone', async () => {
    const row = await storeImage(30);
    softDeleteAsset(row.id, NOW);
    fs.rmSync(fileOf(row));
    const report = await purgeExpiredAssets({ now: NOW + GRACE_MS });
    expect(report).toEqual({ softDeleted: 0, rowsRemoved: 1, filesRemoved: 0, bytesFreed: 0 });
  });

  it('keeps_the_rows_of_a_file_it_cannot_remove_so_the_next_pass_retries_it', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const row = await storeImage(31);
    softDeleteAsset(row.id, NOW);
    // A directory where the file was: unlinking it fails with something other than ENOENT,
    // the way a locked file does on Windows.
    fs.rmSync(fileOf(row));
    fs.mkdirSync(fileOf(row));

    const failed = await purgeExpiredAssets({ now: NOW + GRACE_MS });

    expect(failed).toEqual({ softDeleted: 0, rowsRemoved: 0, filesRemoved: 0, bytesFreed: 0 });
    // The row is what lets a later pass find the file again; without it the file is orphaned.
    expect(countRowsForSha(row.sha256)).toBe(1);

    fs.rmdirSync(fileOf(row));
    fs.writeFileSync(fileOf(row), pngOfLength(500 + 31, 31));
    const retried = await purgeExpiredAssets({ now: NOW + GRACE_MS });
    expect(retried).toMatchObject({ rowsRemoved: 1, filesRemoved: 1 });
    expect(countRowsForSha(row.sha256)).toBe(0);
  });

  it('does_nothing_on_an_empty_library', async () => {
    expect(await purgeExpiredAssets({ now: NOW })).toEqual({
      softDeleted: 0,
      rowsRemoved: 0,
      filesRemoved: 0,
      bytesFreed: 0,
    });
  });

  describe('against a concurrent store of the same content (AC-9)', () => {
    it('never_loses_the_file_a_store_is_about_to_reference', async () => {
      const bytes = pngOfLength(800, 40);
      const old = await storeAssetFromBytes(bytes, input());
      if (!old) throw new Error('fixture store was refused');
      softDeleteAsset(old.id, NOW);
      const target = fileOf(old);

      // Pause the store right after it saw that the file already exists: this is the window
      // in which an unlocked purge would count "no other row" and unlink the file.
      let release: () => void = () => undefined;
      const gate = new Promise<void>((resolve) => {
        release = resolve;
      });
      let reachGate: () => void = () => undefined;
      const reached = new Promise<void>((resolve) => {
        reachGate = resolve;
      });
      const realStat = fsp.stat.bind(fsp);
      vi.spyOn(fsp, 'stat').mockImplementation((async (...args: Parameters<typeof fsp.stat>) => {
        const result = await realStat(...args);
        if (String(args[0]) === target) {
          reachGate();
          await gate;
        }
        return result;
      }) as typeof fsp.stat);

      const storing = storeAssetFromBytes(bytes, input({ now: NOW + GRACE_MS }));
      await reached;
      const purging = purgeExpiredAssets({ now: NOW + GRACE_MS });
      await new Promise((resolve) => setTimeout(resolve, 40));
      release();
      const [fresh, report] = await Promise.all([storing, purging]);

      expect(fresh).not.toBeNull();
      expect(report).toMatchObject({ rowsRemoved: 1, filesRemoved: 0 });
      expect(fs.existsSync(target)).toBe(true);
      expect(getLiveAsset(fresh?.id ?? '', NOW + GRACE_MS)).not.toBeNull();
    });

    it('writes_the_file_again_when_the_same_content_arrives_after_the_purge', async () => {
      const bytes = pngOfLength(800, 41);
      const old = await storeAssetFromBytes(bytes, input());
      if (!old) throw new Error('fixture store was refused');
      softDeleteAsset(old.id, NOW);
      await purgeExpiredAssets({ now: NOW + GRACE_MS });
      expect(fs.existsSync(fileOf(old))).toBe(false);

      const fresh = await storeAssetFromBytes(bytes, input({ now: NOW + GRACE_MS }));
      expect(fs.readFileSync(fileOf(fresh ?? old))).toEqual(Buffer.from(bytes));
    });
  });
});
