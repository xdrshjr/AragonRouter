import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import * as jobsRoute from '@/app/api/admin/capability-jobs/route';
import * as cancelRoute from '@/app/api/admin/capability-jobs/[id]/cancel/route';
import { closeDb, execute, queryOne } from '@/lib/db';
import type { JobDto } from '@/lib/media/view-types';
import {
  apiRequest,
  beginAdminApiTest,
  memberUserId,
  paramsOf,
  readData,
  readError,
  seedAsset,
  seedVideoJob,
  seedVideoUpstream,
  type AdminApiWorld,
} from './admin-fixtures';

/**
 * Spec 7.3 / 5.14 (RV-24): the site-wide job list and the administrator's cancel. The list
 * says who, which model and where it broke - never what a member wrote.
 */

let world: AdminApiWorld;

beforeEach(() => {
  world = beginAdminApiTest();
});

afterEach(() => {
  world.dispose();
  closeDb();
});

const PROMPT = 'a private prompt about my unreleased product';

function listJobs(query = ''): Promise<Response> {
  return jobsRoute.GET(apiRequest('GET', `/api/admin/capability-jobs${query}`));
}

function cancelAsAdmin(id: string): Promise<Response> {
  return cancelRoute.POST(
    apiRequest('POST', `/api/admin/capability-jobs/${id}/cancel`),
    paramsOf({ id }),
  );
}

describe('GET /api/admin/capability-jobs', () => {
  it('shows_every_account_with_the_prompt_length_and_never_the_prompt', async () => {
    const { provider, credentialId } = seedVideoUpstream();
    const member = memberUserId();
    seedVideoJob({ providerId: provider.id, credentialId, userId: member, prompt: PROMPT });

    const response = await listJobs();

    expect(response.status).toBe(200);
    const text = await response.text();
    expect(text).not.toContain(PROMPT);
    expect(text).not.toContain('"prompt"');
    const body = JSON.parse(text) as { data: JobDto[]; nextCursor: string | null };
    expect(body.nextCursor).toBeNull();
    expect(body.data[0]).toMatchObject({
      capability: 'ai_video',
      status: 'queued',
      model: 'doubao-seedance-test',
      userId: member,
      providerId: provider.id,
      origin: 'api',
      asset: null,
      params: {
        promptChars: PROMPT.length,
        duration: 5,
        resolution: '720p',
        aspectRatio: '16:9',
        mode: 'text',
      },
    });
  });

  it('carries_the_asset_of_a_succeeded_job_and_the_error_of_a_failed_one', async () => {
    const { provider, credentialId } = seedVideoUpstream();
    const done = seedVideoJob({ providerId: provider.id, credentialId, status: 'succeeded' });
    const failed = seedVideoJob({ providerId: provider.id, credentialId, status: 'failed' });
    const asset = seedAsset({ kind: 'video' });
    execute('UPDATE media_jobs SET asset_id = ? WHERE id = ?', [asset.id, done]);
    execute(
      `UPDATE media_jobs SET error_code = 'upstream_generation_failed', error_message = 'boom'
        WHERE id = ?`,
      [failed],
    );

    const rows = await readData<JobDto[]>(await listJobs());

    expect(rows.find((row) => row.id === done)?.asset).toMatchObject({
      id: asset.id,
      kind: 'video',
      url: `/api/v1/media/assets/${asset.id}`,
    });
    expect(rows.find((row) => row.id === failed)?.error).toEqual({
      code: 'upstream_generation_failed',
      message: 'boom',
    });
  });

  it('does_not_carry_the_prompt_through_the_title_of_the_jobs_asset', async () => {
    const { provider, credentialId } = seedVideoUpstream();
    const done = seedVideoJob({ providerId: provider.id, credentialId, status: 'succeeded' });
    const asset = seedAsset({ kind: 'video', title: 'a secret prompt of the member' });
    execute('UPDATE media_jobs SET asset_id = ? WHERE id = ?', [asset.id, done]);

    const response = await listJobs();

    const text = await response.text();
    expect(text).toContain(asset.id);
    expect(text).not.toContain('a secret prompt of the member');
  });

  it('filters_by_status_capability_and_account', async () => {
    const { provider, credentialId } = seedVideoUpstream();
    const member = memberUserId();
    seedVideoJob({ providerId: provider.id, credentialId, userId: member, status: 'running' });
    seedVideoJob({ providerId: provider.id, credentialId, userId: null, status: 'succeeded' });

    const running = await readData<JobDto[]>(await listJobs('?status=running'));
    const mine = await readData<JobDto[]>(await listJobs(`?userId=${member}`));
    const none = await readData<JobDto[]>(await listJobs('?capabilityId=tts'));

    expect(running.map((row) => row.status)).toEqual(['running']);
    expect(mine).toHaveLength(1);
    expect(none).toEqual([]);
  });

  it('pages_newest_first_with_a_cursor', async () => {
    const { provider, credentialId } = seedVideoUpstream();
    const ids = [1, 2, 3].map((tick) =>
      seedVideoJob({ providerId: provider.id, credentialId, now: 1_700_000_000_000 + tick }),
    );

    const first = (await (await listJobs('?limit=2')).json()) as {
      data: JobDto[];
      nextCursor: string | null;
    };
    const second = (await (await listJobs(`?limit=2&cursor=${first.nextCursor}`)).json()) as {
      data: JobDto[];
      nextCursor: string | null;
    };

    expect(first.data.map((row) => row.id)).toEqual([ids[2], ids[1]]);
    expect(second.data.map((row) => row.id)).toEqual([ids[0]]);
    expect(second.nextCursor).toBeNull();
  });

  it('answers_400_for_an_unknown_status_capability_a_bad_limit_and_a_foreign_cursor', async () => {
    const statuses = await Promise.all([
      listJobs('?status=paused'),
      listJobs('?capabilityId=ai_music'),
      listJobs('?limit=201'),
      listJobs('?limit=abc'),
      listJobs('?cursor=not-a-cursor'),
    ]);

    expect(statuses.map((response) => response.status)).toEqual([400, 400, 400, 400, 400]);
    expect((await readError(statuses[4] as Response)).code).toBe('invalid_cursor');
  });
});

describe('POST /api/admin/capability-jobs/{id}/cancel', () => {
  it('cancels_anybodys_running_job_with_202_and_says_the_upstream_keeps_running', async () => {
    const { provider, credentialId } = seedVideoUpstream();
    const id = seedVideoJob({
      providerId: provider.id,
      credentialId,
      userId: memberUserId(),
      status: 'running',
      prompt: PROMPT,
    });

    const response = await cancelAsAdmin(id);

    expect(response.status).toBe(202);
    const text = await response.text();
    expect(text).not.toContain(PROMPT);
    const { data } = JSON.parse(text) as {
      data: { job: JobDto; upstreamStillRunning: boolean; notice: string };
    };
    expect(data.job).toMatchObject({ id, status: 'cancelled', userId: expect.any(String) });
    expect(data.upstreamStillRunning).toBe(true);
    expect(data.notice).toContain('still billed');
    const stored = queryOne<{ status: string }>('SELECT status FROM media_jobs WHERE id = ?', [id]);
    expect(stored?.status).toBe('cancelled');
  });

  it('answers_409_job_already_finished_for_a_terminal_job', async () => {
    const { provider, credentialId } = seedVideoUpstream();
    const id = seedVideoJob({ providerId: provider.id, credentialId, status: 'succeeded' });

    const response = await cancelAsAdmin(id);

    expect(response.status).toBe(409);
    expect((await readError(response)).code).toBe('job_already_finished');
  });

  it('answers_404_for_an_unknown_job', async () => {
    const response = await cancelAsAdmin('missing');

    expect(response.status).toBe(404);
    expect((await readError(response)).code).toBe('not_found');
  });
});
