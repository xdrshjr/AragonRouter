import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import * as assetsRoute from '@/app/api/admin/media-assets/route';
import * as assetRoute from '@/app/api/admin/media-assets/[id]/route';
import * as purgeRoute from '@/app/api/admin/media-assets/purge/route';
import { createApiKey } from '@/lib/apikeys';
import { newId } from '@/lib/crypto';
import { closeDb, queryOne } from '@/lib/db';
import type { AssetAdminDto, AssetUsageDto, PurgeReportDto } from '@/lib/media/view-types';
import { createMemberUser } from '../../test-helpers';
import {
  apiRequest,
  beginAdminApiTest,
  paramsOf,
  readData,
  readError,
  seedAsset,
  type AdminApiWorld,
} from './admin-fixtures';

/**
 * Spec 7.3 / 5.8.4: the site-wide asset library, its storage usage, the admin delete and the
 * retention pass (with its dry run).
 */

let world: AdminApiWorld;

beforeEach(() => {
  world = beginAdminApiTest();
});

afterEach(() => {
  world.dispose();
  closeDb();
});

interface AssetsBody {
  data: AssetAdminDto[];
  nextCursor: string | null;
  usage: AssetUsageDto;
}

async function listAssets(query = ''): Promise<{ response: Response; body: AssetsBody }> {
  const response = await assetsRoute.GET(apiRequest('GET', `/api/admin/media-assets${query}`));
  return { response, body: (await response.clone().json()) as AssetsBody };
}

function deleteAsset(id: string): Promise<Response> {
  return assetRoute.DELETE(apiRequest('DELETE', `/api/admin/media-assets/${id}`), paramsOf({ id }));
}

function purge(body?: unknown): Promise<Response> {
  return purgeRoute.POST(apiRequest('POST', '/api/admin/media-assets/purge', { body }));
}

function deletedAt(id: string): number | null | undefined {
  const row = queryOne<{ deleted_at: number | null }>(
    'SELECT deleted_at FROM media_assets WHERE id = ?',
    [id],
  );
  return row?.deleted_at;
}

describe('GET /api/admin/media-assets', () => {
  it('lists_every_accounts_assets_with_owner_fields_and_the_usage_block', async () => {
    const member = createMemberUser('asset-member');
    const mine = seedAsset({ userId: member.id, bytes: 2000, title: 'cat' });
    seedAsset({ userId: 'someone-else', bytes: 500, kind: 'audio' });

    const { response, body } = await listAssets();

    expect(response.status).toBe(200);
    expect(body.data).toHaveLength(2);
    expect(body.data.find((row) => row.id === mine.id)).toMatchObject({
      userId: member.id,
      // The title of a generated asset is the member's prompt: the admin view drops it (RV-24).
      title: null,
      kind: 'image',
      bytes: 2000,
      deleted: false,
      url: `/api/v1/media/assets/${mine.id}`,
    });
    expect(body.nextCursor).toBeNull();
    expect(body.usage.totalBytes).toBe(2500);
    expect(body.usage.topUsers[0]).toEqual({
      userId: member.id,
      label: 'asset-member',
      bytes: 2000,
    });
  });

  it('shows_the_credit_line_of_an_ingested_asset_but_never_the_prompt_of_a_generated_one', async () => {
    const member = createMemberUser('title-member');
    const generated = seedAsset({ userId: member.id, title: 'my private prompt' });
    const ingested = seedAsset({ userId: member.id, title: 'Photo by A', origin: 'ingest' });

    const { body } = await listAssets();

    expect(body.data.find((row) => row.id === generated.id)?.title).toBeNull();
    expect(body.data.find((row) => row.id === ingested.id)?.title).toBe('Photo by A');
    expect(JSON.stringify(body)).not.toContain('my private prompt');
  });

  it('caps_the_top_users_at_ten_largest_first', async () => {
    for (let index = 1; index <= 12; index += 1) {
      seedAsset({ userId: `user-${index}`, bytes: index * 100 });
    }

    const { body } = await listAssets();

    expect(body.usage.topUsers).toHaveLength(10);
    expect(body.usage.topUsers.map((entry) => entry.bytes)).toEqual(
      [1200, 1100, 1000, 900, 800, 700, 600, 500, 400, 300],
    );
    expect(body.usage.totalBytes).toBe(7800);
  });

  it('files_a_system_key_as_key_colon_id_with_the_key_name_as_label', async () => {
    const key = createApiKey('render farm', newId()).public;
    seedAsset({ userId: null, ownerApiKeyId: key.id, bytes: 300 });

    const { body } = await listAssets();

    expect(body.usage.topUsers).toEqual([
      { userId: `key:${key.id}`, label: 'render farm', bytes: 300 },
    ]);
  });

  it('filters_by_account_and_kind_and_hides_deleted_and_expired_rows', async () => {
    seedAsset({ userId: 'a', kind: 'image' });
    seedAsset({ userId: 'a', kind: 'video' });
    seedAsset({ userId: 'b', kind: 'image' });
    seedAsset({ userId: 'a', deletedAt: Date.now() });
    seedAsset({ userId: 'a', expiresAt: Date.now() - 1000 });

    const byUser = await listAssets('?userId=a');
    const byKind = await listAssets('?kind=video');

    expect(byUser.body.data).toHaveLength(2);
    expect(byKind.body.data.map((row) => row.kind)).toEqual(['video']);
  });

  it('pages_newest_first_with_a_cursor', async () => {
    const ids = [1, 2, 3].map(
      (tick) => seedAsset({ userId: 'a', createdAt: 1_700_000_000_000 + tick }).id,
    );

    const first = await listAssets('?limit=2');
    const second = await listAssets(`?limit=2&cursor=${first.body.nextCursor}`);

    expect(first.body.data.map((row) => row.id)).toEqual([ids[2], ids[1]]);
    expect(second.body.data.map((row) => row.id)).toEqual([ids[0]]);
    expect(second.body.nextCursor).toBeNull();
  });

  it('answers_400_for_an_unknown_kind_a_bad_limit_and_a_foreign_cursor', async () => {
    const statuses = await Promise.all([
      listAssets('?kind=document'),
      listAssets('?limit=0'),
      listAssets('?cursor=garbage'),
    ]);

    expect(statuses.map((entry) => entry.response.status)).toEqual([400, 400, 400]);
  });
});

describe('DELETE /api/admin/media-assets/{id}', () => {
  it('soft_deletes_with_204_and_the_row_leaves_the_list', async () => {
    const asset = seedAsset({ userId: 'a' });

    const response = await deleteAsset(asset.id);

    expect(response.status).toBe(204);
    expect(await response.text()).toBe('');
    expect(deletedAt(asset.id)).toEqual(expect.any(Number));
    expect((await listAssets()).body.data).toEqual([]);
  });

  it('is_idempotent_for_an_asset_that_exists', async () => {
    const asset = seedAsset({ userId: 'a' });
    await deleteAsset(asset.id);
    const firstStamp = deletedAt(asset.id);

    const again = await deleteAsset(asset.id);

    expect(again.status).toBe(204);
    expect(deletedAt(asset.id)).toBe(firstStamp);
  });

  it('answers_404_not_found_for_an_unknown_id', async () => {
    const response = await deleteAsset(randomUUID());

    expect(response.status).toBe(404);
    expect((await readError(response)).code).toBe('not_found');
  });
});

describe('POST /api/admin/media-assets/purge', () => {
  it('reports_what_a_dry_run_would_do_and_changes_nothing', async () => {
    const expired = seedAsset({ userId: 'a', expiresAt: Date.now() - 1000 });

    const response = await purge({ dryRun: true });

    expect(response.status).toBe(200);
    expect(await readData<PurgeReportDto>(response)).toEqual({
      softDeleted: 1,
      rowsRemoved: 0,
      filesRemoved: 0,
      bytesFreed: 0,
    });
    expect(deletedAt(expired.id)).toBeNull();
  });

  it('soft_deletes_the_expired_rows_for_real_and_accepts_an_absent_body', async () => {
    const expired = seedAsset({ userId: 'a', expiresAt: Date.now() - 1000 });
    const forever = seedAsset({ userId: 'a', expiresAt: null });

    const response = await purge();

    expect(await readData<PurgeReportDto>(response)).toMatchObject({ softDeleted: 1 });
    expect(deletedAt(expired.id)).toEqual(expect.any(Number));
    expect(deletedAt(forever.id)).toBeNull();
  });

  it('answers_400_for_a_dryRun_that_is_not_a_boolean_and_runs_nothing', async () => {
    const expired = seedAsset({ userId: 'a', expiresAt: Date.now() - 1000 });

    const response = await purge({ dryRun: 'yes' });

    expect(response.status).toBe(400);
    expect(deletedAt(expired.id)).toBeNull();
  });
});
