import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { runSchedulerBeat } from '@/lib/media/jobs/scheduler';
import { getAsset } from '@/lib/media/assets/repository';
import { storeAssetFromBytes } from '@/lib/media/assets/store';
import { getJob } from '@/lib/media/jobs/repository';
import { createMemberUser, prepareTestEnv } from '../../test-helpers';
import { seedJob, seedProvider } from '../caller-fixtures';
import {
  makeAssetsRoot,
  NOW,
  pngOfLength,
  resetMediaEnv,
  setMediaEnv,
} from '../assets/fixtures';

/**
 * AC-40 (RT-2): the orphan sweep is a step of the hourly beat. `orphans.test.ts` calls the sweep
 * directly; this file proves the scheduler really runs it, so removing the step turns it red.
 */

let assets: ReturnType<typeof makeAssetsRoot>;

beforeEach(() => {
  prepareTestEnv();
  assets = makeAssetsRoot();
  setMediaEnv({ MEDIA_ASSETS_DIR: assets.root });
  // The scheduler keeps its state on globalThis; a fresh beat must count as "an hour has passed".
  (globalThis as Record<string, unknown>).__aragonMediaJobScheduler = undefined;
  // The sweep refuses to run on an empty users table, so the world has one account.
  createMemberUser('bystander');
});

afterEach(() => {
  (globalThis as Record<string, unknown>).__aragonMediaJobScheduler = undefined;
  vi.restoreAllMocks();
  resetMediaEnv();
  assets.dispose();
});

describe('the hourly beat reclaims the data of accounts that no longer exist', () => {
  it('soft_deletes_the_assets_and_cancels_the_live_jobs_of_a_missing_account', async () => {
    const owner = { userId: 'ghost', apiKeyId: null, isAdmin: false };
    const row = await storeAssetFromBytes(pngOfLength(600, 9), {
      owner,
      origin: 'generated',
      now: NOW,
    });
    if (!row) throw new Error('fixture store was refused');
    const jobId = seedJob(seedProvider('ai_video'), { userId: 'ghost', status: 'running' });

    await runSchedulerBeat(NOW);

    expect(getAsset(row.id)?.deleted_at).toBe(NOW);
    expect(getJob(jobId)?.status).toBe('cancelled');
  });

  it('leaves_the_data_of_an_existing_account_alone', async () => {
    const member = createMemberUser('present');
    const owner = { userId: member.id, apiKeyId: null, isAdmin: false };
    const row = await storeAssetFromBytes(pngOfLength(600, 10), {
      owner,
      origin: 'generated',
      now: NOW,
    });
    if (!row) throw new Error('fixture store was refused');

    await runSchedulerBeat(NOW);

    expect(getAsset(row.id)?.deleted_at).toBeNull();
  });
});
