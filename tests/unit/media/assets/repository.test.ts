import { beforeEach, describe, expect, it } from 'vitest';
import { MediaValidationError } from '@/lib/media/errors';
import {
  canDeleteAsset,
  canReadAsset,
  countLiveRowsForSha,
  countRowsForSha,
  deleteAssetFor,
  getAsset,
  getLiveAsset,
  listAllAssets,
  listAssetsForUser,
  softDeleteAsset,
  sumUserBytes,
  topStorageUsers,
  totalBytes,
} from '@/lib/media/assets/repository';
import { prepareTestEnv } from '../../test-helpers';
import { adminCaller, memberCaller, systemKeyCaller } from '../caller-fixtures';
import { assetRow, DAY_MS, NOW, seedAsset } from './fixtures';

describe('asset repository', () => {
  beforeEach(() => {
    prepareTestEnv();
  });

  describe('reads', () => {
    it('round_trips_every_column_through_insert_and_get', () => {
      const row = seedAsset({
        title: 'a cat',
        width: 640,
        height: 480,
        duration_ms: 1200,
        attribution_json: '{"source":"pexels"}',
        capability_id: 'image_search',
        provider_id: 'provider-1',
        job_id: 'job-1',
        owner_api_key_id: 'key-1',
        expires_at: NOW + DAY_MS,
      });
      expect(getAsset(row.id)).toEqual(row);
    });

    it('returns_null_for_an_unknown_id', () => {
      expect(getAsset('missing')).toBeNull();
      expect(getLiveAsset('missing')).toBeNull();
    });

    it('hides_a_soft_deleted_row_from_getLiveAsset_but_not_from_getAsset', () => {
      const row = seedAsset({ deleted_at: NOW });
      expect(getAsset(row.id)?.deleted_at).toBe(NOW);
      expect(getLiveAsset(row.id, NOW)).toBeNull();
    });

    it('hides_an_expired_row_from_getLiveAsset_until_it_is_purged', () => {
      const row = seedAsset({ expires_at: NOW - 1 });
      expect(getLiveAsset(row.id, NOW)).toBeNull();
      expect(getLiveAsset(row.id, NOW - 10)?.id).toBe(row.id);
    });
  });

  describe('listing', () => {
    it('lists_only_the_requesting_users_visible_assets_newest_first', () => {
      const oldest = seedAsset({ user_id: 'user-1', created_at: NOW + 1 });
      const newest = seedAsset({ user_id: 'user-1', created_at: NOW + 3 });
      seedAsset({ user_id: 'user-2', created_at: NOW + 2 });
      seedAsset({ user_id: null, owner_api_key_id: 'key-system', created_at: NOW + 2 });
      seedAsset({ user_id: 'user-1', created_at: NOW + 4, deleted_at: NOW });
      seedAsset({ user_id: 'user-1', created_at: NOW + 5, expires_at: NOW - 1 });
      const page = listAssetsForUser({ userId: 'user-1', limit: 10, now: NOW });
      expect(page.rows.map((row) => row.id)).toEqual([newest.id, oldest.id]);
      expect(page.nextCursor).toBeNull();
    });

    it('filters_by_kind', () => {
      seedAsset({ kind: 'image', created_at: NOW + 1 });
      const audio = seedAsset({ kind: 'audio', mime: 'audio/mpeg', created_at: NOW + 2 });
      const page = listAssetsForUser({ userId: 'user-1', kind: 'audio', limit: 10, now: NOW });
      expect(page.rows.map((row) => row.id)).toEqual([audio.id]);
    });

    it('pages_with_a_cursor_without_skipping_or_repeating_rows', () => {
      const seeded = [1, 2, 3, 4, 5].map((offset) => seedAsset({ created_at: NOW + offset }));
      const first = listAssetsForUser({ userId: 'user-1', limit: 2, now: NOW });
      expect(first.rows.map((row) => row.id)).toEqual([seeded[4]?.id, seeded[3]?.id]);
      expect(first.nextCursor).toEqual(expect.any(String));
      const second = listAssetsForUser({
        userId: 'user-1',
        limit: 2,
        cursor: first.nextCursor,
        now: NOW,
      });
      expect(second.rows.map((row) => row.id)).toEqual([seeded[2]?.id, seeded[1]?.id]);
      const last = listAssetsForUser({
        userId: 'user-1',
        limit: 2,
        cursor: second.nextCursor,
        now: NOW,
      });
      expect(last.rows.map((row) => row.id)).toEqual([seeded[0]?.id]);
      expect(last.nextCursor).toBeNull();
    });

    it('keeps_rows_that_share_a_timestamp_in_a_stable_order_across_pages', () => {
      [1, 2, 3].forEach(() => seedAsset({ created_at: NOW }));
      const first = listAssetsForUser({ userId: 'user-1', limit: 2, now: NOW });
      const second = listAssetsForUser({
        userId: 'user-1',
        limit: 2,
        cursor: first.nextCursor,
        now: NOW,
      });
      const ids = [...first.rows, ...second.rows].map((row) => row.id);
      expect(new Set(ids).size).toBe(3);
    });

    it.each(['garbage', '123', '123|', '|abc', "1|'; DROP TABLE media_assets;--"])(
      'rejects_the_cursor_%j_with_invalid_cursor',
      (cursor) => {
        const attempt = (): unknown => listAssetsForUser({ userId: 'user-1', limit: 5, cursor });
        expect(attempt).toThrow(MediaValidationError);
        try {
          attempt();
        } catch (error) {
          expect((error as MediaValidationError).code).toBe('invalid_cursor');
        }
      },
    );

    it('lets_the_admin_list_every_account_and_narrow_to_one', () => {
      const mine = seedAsset({ user_id: 'user-1', created_at: NOW + 1 });
      const theirs = seedAsset({ user_id: 'user-2', created_at: NOW + 2 });
      const system = seedAsset({ user_id: null, owner_api_key_id: 'key-1', created_at: NOW + 3 });
      const all = listAllAssets({ limit: 10, now: NOW });
      expect(all.rows.map((row) => row.id)).toEqual([system.id, theirs.id, mine.id]);
      const narrowed = listAllAssets({ userId: 'user-2', limit: 10, now: NOW });
      expect(narrowed.rows.map((row) => row.id)).toEqual([theirs.id]);
    });

    it('caps_an_absurd_limit', () => {
      seedAsset();
      expect(listAssetsForUser({ userId: 'user-1', limit: 1_000_000 }).rows).toHaveLength(1);
      expect(listAssetsForUser({ userId: 'user-1', limit: Number.NaN }).rows).toHaveLength(1);
    });
  });

  describe('storage accounting', () => {
    it('sums_the_live_rows_of_an_account_and_ignores_deleted_and_expired_ones', () => {
      seedAsset({ user_id: 'user-1', bytes: 100 });
      seedAsset({ user_id: 'user-1', bytes: 200 });
      seedAsset({ user_id: 'user-1', bytes: 400, deleted_at: NOW });
      seedAsset({ user_id: 'user-1', bytes: 800, expires_at: NOW - 1 });
      seedAsset({ user_id: 'user-2', bytes: 1600 });
      expect(sumUserBytes({ userId: 'user-1', apiKeyId: null }, NOW)).toBe(300);
    });

    it('charges_rows_that_share_a_file_once_each', () => {
      const sha256 = 'f'.repeat(64);
      seedAsset({ user_id: 'user-1', sha256, bytes: 500 });
      seedAsset({ user_id: 'user-1', sha256, bytes: 500 });
      expect(sumUserBytes({ userId: 'user-1', apiKeyId: null }, NOW)).toBe(1000);
    });

    it('counts_a_members_key_uploads_under_the_account_not_the_key', () => {
      seedAsset({ user_id: 'user-1', owner_api_key_id: 'key-member', bytes: 70 });
      expect(sumUserBytes({ userId: 'user-1', apiKeyId: 'key-member' }, NOW)).toBe(70);
      expect(sumUserBytes({ userId: null, apiKeyId: 'key-member' }, NOW)).toBe(0);
    });

    it('aggregates_a_system_key_by_its_key_id', () => {
      seedAsset({ user_id: null, owner_api_key_id: 'key-system', bytes: 11 });
      seedAsset({ user_id: null, owner_api_key_id: 'key-system', bytes: 22 });
      seedAsset({ user_id: null, owner_api_key_id: 'key-other', bytes: 44 });
      expect(sumUserBytes({ userId: null, apiKeyId: 'key-system' }, NOW)).toBe(33);
    });

    it('reports_zero_for_an_account_with_nothing_stored', () => {
      expect(sumUserBytes({ userId: 'nobody', apiKeyId: null }, NOW)).toBe(0);
      expect(totalBytes()).toBe(0);
    });

    it('lists_at_most_ten_top_users_biggest_first', () => {
      for (let index = 1; index <= 12; index += 1) {
        seedAsset({ user_id: `user-${index}`, bytes: index * 10 });
      }
      seedAsset({ user_id: null, owner_api_key_id: 'key-system', bytes: 5000 });
      const top = topStorageUsers();
      expect(top).toHaveLength(10);
      expect(top[0]).toEqual({ userId: null, apiKeyId: 'key-system', bytes: 5000, assets: 1 });
      expect(top[1]).toEqual({ userId: 'user-12', apiKeyId: null, bytes: 120, assets: 1 });
      expect(topStorageUsers(50)).toHaveLength(10);
      expect(topStorageUsers(3)).toHaveLength(3);
    });

    it('does_not_count_soft_deleted_rows_in_the_top_list_or_the_total', () => {
      seedAsset({ user_id: 'user-1', bytes: 10 });
      seedAsset({ user_id: 'user-1', bytes: 90, deleted_at: NOW });
      expect(topStorageUsers()).toEqual([
        { userId: 'user-1', apiKeyId: null, bytes: 10, assets: 1 },
      ]);
      expect(totalBytes()).toBe(10);
    });
  });

  describe('reference counts', () => {
    it('counts_live_rows_separately_from_all_rows_of_a_hash', () => {
      const sha256 = 'a'.repeat(64);
      seedAsset({ sha256 });
      seedAsset({ sha256, deleted_at: NOW });
      seedAsset({ sha256: 'b'.repeat(64) });
      expect(countLiveRowsForSha(sha256)).toBe(1);
      expect(countRowsForSha(sha256)).toBe(2);
      expect(countLiveRowsForSha('c'.repeat(64))).toBe(0);
    });
  });

  describe('soft delete', () => {
    it('reports_whether_the_row_actually_changed', () => {
      const row = seedAsset();
      expect(softDeleteAsset(row.id, NOW)).toBe(true);
      expect(getAsset(row.id)?.deleted_at).toBe(NOW);
      expect(softDeleteAsset(row.id, NOW + 5)).toBe(false);
      expect(getAsset(row.id)?.deleted_at).toBe(NOW);
      expect(softDeleteAsset('missing', NOW)).toBe(false);
    });
  });

  describe('ownership', () => {
    it('lets_the_owner_and_an_admin_read_and_delete_but_not_another_member', () => {
      const row = assetRow({ user_id: 'user-1' });
      expect(canReadAsset(memberCaller(), row)).toBe(true);
      expect(canDeleteAsset(memberCaller(), row)).toBe(true);
      expect(canReadAsset(adminCaller(), row)).toBe(true);
      expect(canReadAsset(memberCaller({ userId: 'user-2' }), row)).toBe(false);
      expect(canDeleteAsset(memberCaller({ userId: 'user-2' }), row)).toBe(false);
    });

    it('limits_an_unowned_asset_to_its_producing_key_and_admins', () => {
      const row = assetRow({ user_id: null, owner_api_key_id: 'key-system-1' });
      expect(canReadAsset(systemKeyCaller('key-system-1'), row)).toBe(true);
      expect(canReadAsset(systemKeyCaller('key-system-2'), row)).toBe(false);
      expect(canReadAsset(memberCaller(), row)).toBe(false);
      expect(canReadAsset(adminCaller(), row)).toBe(true);
    });
  });

  describe('deleteAssetFor', () => {
    it('deletes_the_callers_own_asset_and_is_idempotent_afterwards', async () => {
      const row = seedAsset({ user_id: 'user-1' });
      expect(await deleteAssetFor(memberCaller(), row.id, NOW)).toBe('deleted');
      expect(getAsset(row.id)?.deleted_at).toBe(NOW);
      expect(await deleteAssetFor(memberCaller(), row.id, NOW + 1)).toBe('already_deleted');
      expect(getAsset(row.id)?.deleted_at).toBe(NOW);
    });

    it('answers_not_found_for_somebody_elses_asset_without_touching_it', async () => {
      const row = seedAsset({ user_id: 'user-2' });
      expect(await deleteAssetFor(memberCaller(), row.id, NOW)).toBe('not_found');
      expect(getAsset(row.id)?.deleted_at).toBeNull();
    });

    it('answers_not_found_for_an_unknown_id_exactly_like_for_a_foreign_one', async () => {
      expect(await deleteAssetFor(memberCaller(), 'no-such-id', NOW)).toBe('not_found');
    });

    it('hides_an_already_deleted_foreign_asset_as_not_found', async () => {
      const row = seedAsset({ user_id: 'user-2', deleted_at: NOW });
      expect(await deleteAssetFor(memberCaller(), row.id, NOW + 1)).toBe('not_found');
    });

    it('lets_a_system_key_delete_only_what_it_produced', async () => {
      const own = seedAsset({ user_id: null, owner_api_key_id: 'key-system-1' });
      const foreign = seedAsset({ user_id: 'user-2' });
      const caller = systemKeyCaller('key-system-1');
      expect(await deleteAssetFor(caller, own.id, NOW)).toBe('deleted');
      expect(await deleteAssetFor(caller, foreign.id, NOW)).toBe('not_found');
    });

    it('lets_an_admin_delete_any_account_asset', async () => {
      const row = seedAsset({ user_id: 'user-2' });
      expect(await deleteAssetFor(adminCaller(), row.id, NOW)).toBe('deleted');
    });
  });
});
