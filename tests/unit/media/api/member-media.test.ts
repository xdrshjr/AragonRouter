import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import * as memberAssetsRoute from '@/app/api/me/media/assets/route';
import * as memberJobsRoute from '@/app/api/me/media/jobs/route';
import { closeDb, execute } from '@/lib/db';
import type { AssetDto, JobDto } from '@/lib/media/view-types';
import { createMemberUser } from '../../test-helpers';
import {
  apiRequest,
  beginAdminApiTest,
  readData,
  readError,
  seedAsset,
  seedVideoJob,
  seedVideoUpstream,
  type AdminApiWorld,
  type Role,
} from './admin-fixtures';

/**
 * Spec 7.4: `GET /api/me/media/jobs` and `/assets` answer the signed-in account's own rows
 * only, an administrator included, with the member's own view of a job (the prompt is
 * visible to its owner, unlike on the admin list).
 */

let world: AdminApiWorld;

beforeEach(() => {
  world = beginAdminApiTest();
});

afterEach(() => {
  world.dispose();
  closeDb();
});

const PROMPT = 'my own prompt about a lighthouse';

function listJobs(role: Role, query = ''): Promise<Response> {
  return memberJobsRoute.GET(apiRequest('GET', `/api/me/media/jobs${query}`, { role }));
}

function listAssets(role: Role, query = ''): Promise<Response> {
  return memberAssetsRoute.GET(apiRequest('GET', `/api/me/media/assets${query}`, { role }));
}

describe('GET /api/me/media/jobs', () => {
  it('returns_the_owners_prompt_and_no_admin_only_fields', async () => {
    const me = createMemberUser('member-1');
    const video = seedVideoUpstream();
    seedVideoJob({
      providerId: video.provider.id,
      credentialId: video.credentialId,
      userId: me.id,
      prompt: PROMPT,
    });

    const response = await listJobs('member');

    expect(response.status).toBe(200);
    const body = (await response.json()) as { data: JobDto[]; nextCursor: string | null };
    expect(body.nextCursor).toBeNull();
    expect(body.data[0]).toMatchObject({
      capability: 'ai_video',
      status: 'queued',
      params: { prompt: PROMPT, promptChars: PROMPT.length, duration: 5 },
    });
    // Who ran it and on which upstream is operator information.
    expect(body.data[0]).not.toHaveProperty('userId');
    expect(body.data[0]).not.toHaveProperty('providerId');
    expect(body.data[0]).not.toHaveProperty('apiKeyId');
  });

  it('shows_only_the_callers_jobs_even_to_an_administrator', async () => {
    const me = createMemberUser('member-1');
    const video = seedVideoUpstream();
    const base = { providerId: video.provider.id, credentialId: video.credentialId };
    const mine = seedVideoJob({ ...base, userId: me.id });
    seedVideoJob({ ...base, userId: 'someone-else' });
    seedVideoJob({ ...base, userId: null, apiKeyId: 'system-key' });

    const asMember = await readData<JobDto[]>(await listJobs('member'));
    const asAdmin = await readData<JobDto[]>(await listJobs('admin'));

    expect(asMember.map((row) => row.id)).toEqual([mine]);
    expect(asAdmin).toEqual([]);
  });

  it('filters_by_status_and_pages_with_a_cursor', async () => {
    const me = createMemberUser('member-1');
    const video = seedVideoUpstream();
    const ids = [1, 2, 3].map((tick) =>
      seedVideoJob({
        providerId: video.provider.id,
        credentialId: video.credentialId,
        userId: me.id,
        now: 1_700_000_000_000 + tick,
      }),
    );
    execute("UPDATE media_jobs SET status = 'failed' WHERE id = ?", [ids[0] as string]);

    const failed = await readData<JobDto[]>(await listJobs('member', '?status=failed'));
    const first = (await (await listJobs('member', '?limit=1')).json()) as {
      data: JobDto[];
      nextCursor: string | null;
    };
    const next = await listJobs('member', `?limit=1&cursor=${first.nextCursor}`);
    const second = (await next.json()) as { data: JobDto[] };

    expect(failed.map((row) => row.id)).toEqual([ids[0]]);
    expect(first.data.map((row) => row.id)).toEqual([ids[2]]);
    expect(second.data.map((row) => row.id)).toEqual([ids[1]]);
  });

  it('answers_400_for_an_unknown_status_a_bad_limit_and_a_foreign_cursor', async () => {
    const statuses = await Promise.all([
      listJobs('member', '?status=paused'),
      listJobs('member', '?limit=500'),
      listJobs('member', '?cursor=oops'),
    ]);

    expect(statuses.map((response) => response.status)).toEqual([400, 400, 400]);
    expect((await readError(statuses[2] as Response)).code).toBe('invalid_cursor');
  });
});

describe('GET /api/me/media/assets', () => {
  it('lists_the_callers_live_assets_with_title_and_relative_url_and_hides_the_rest', async () => {
    const me = createMemberUser('member-1');
    const mine = seedAsset({ userId: me.id, title: 'lighthouse', bytes: 321 });
    seedAsset({ userId: me.id, deletedAt: Date.now() });
    seedAsset({ userId: me.id, expiresAt: Date.now() - 1000 });
    seedAsset({ userId: 'someone-else' });
    seedAsset({ userId: null, ownerApiKeyId: 'system-key' });

    const response = await listAssets('member');

    expect(response.status).toBe(200);
    const body = (await response.json()) as { data: AssetDto[]; nextCursor: string | null };
    expect(body.data).toHaveLength(1);
    expect(body.data[0]).toMatchObject({
      id: mine.id,
      title: 'lighthouse',
      bytes: 321,
      kind: 'image',
      url: `/api/v1/media/assets/${mine.id}`,
    });
    expect(body.data[0]).not.toHaveProperty('userId');
    expect(body.nextCursor).toBeNull();
  });

  it('shows_an_administrator_only_their_own_assets_here', async () => {
    createMemberUser('member-1');
    seedAsset({ userId: createMemberUser('member-1').id });

    const rows = await readData<AssetDto[]>(await listAssets('admin'));

    expect(rows).toEqual([]);
  });

  it('filters_by_kind_and_pages_with_a_cursor', async () => {
    const me = createMemberUser('member-1');
    const ids = [1, 2, 3].map(
      (tick) => seedAsset({ userId: me.id, kind: 'image', createdAt: 1_700_000_000_000 + tick }).id,
    );
    seedAsset({ userId: me.id, kind: 'video' });

    const videos = await readData<AssetDto[]>(await listAssets('member', '?kind=video'));
    const first = (await (await listAssets('member', '?kind=image&limit=2')).json()) as {
      data: AssetDto[];
      nextCursor: string | null;
    };
    const second = (await (
      await listAssets('member', `?kind=image&limit=2&cursor=${first.nextCursor}`)
    ).json()) as { data: AssetDto[]; nextCursor: string | null };

    expect(videos).toHaveLength(1);
    expect(first.data.map((row) => row.id)).toEqual([ids[2], ids[1]]);
    expect(second.data.map((row) => row.id)).toEqual([ids[0]]);
    expect(second.nextCursor).toBeNull();
  });

  it('answers_400_for_an_unknown_kind_a_bad_limit_and_a_foreign_cursor', async () => {
    const statuses = await Promise.all([
      listAssets('member', '?kind=document'),
      listAssets('member', '?limit=0'),
      listAssets('member', '?cursor=oops'),
    ]);

    expect(statuses.map((response) => response.status)).toEqual([400, 400, 400]);
  });
});
