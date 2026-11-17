import fs from 'node:fs';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { DELETE as deleteAsset, GET as readAsset } from '@/app/api/v1/media/assets/[id]/route';
import { POST as cancelJob } from '@/app/api/v1/media/jobs/[id]/cancel/route';
import { GET as readJob } from '@/app/api/v1/media/jobs/[id]/route';
import { execute } from '@/lib/db';
import { absolutePathFor } from '@/lib/media/assets/paths';
import type { MediaAssetRow } from '@/lib/media/types';
import { seedJob } from '../caller-fixtures';
import { pngOfLength } from '../assets/fixtures';
import {
  apiRequest,
  beginMediaApiTest,
  idContext,
  issueKey,
  makeAdministrator,
  makeMember,
  provisionCapability,
  readError,
  resolveCaller,
  storeTestAsset,
  type Account,
  type IssuedKey,
  type MediaApiWorld,
} from './fixtures';

type HeaderMap = Record<string, string>;

const CONTENT = pngOfLength(1000, 5);
const NOT_FOUND = { message: 'not found', code: 'not_found' };

function getAsset(id: string, headers: HeaderMap): Promise<Response> {
  return readAsset(apiRequest('GET', `/api/v1/media/assets/${id}`, { headers }), idContext(id));
}

function removeAsset(id: string, headers: HeaderMap): Promise<Response> {
  const request = apiRequest('DELETE', `/api/v1/media/assets/${id}`, { headers });
  return deleteAsset(request, idContext(id));
}

function getJob(id: string, headers: HeaderMap): Promise<Response> {
  return readJob(apiRequest('GET', `/api/v1/media/jobs/${id}`, { headers }), idContext(id));
}

function stopJob(id: string, headers: HeaderMap): Promise<Response> {
  const request = apiRequest('POST', `/api/v1/media/jobs/${id}/cancel`, { headers });
  return cancelJob(request, idContext(id));
}

/** Everyone who can knock on the asset and job routes. */
interface People {
  alice: Account;
  bob: Account;
  admin: Account;
  aliceKey: IssuedKey;
  bobKey: IssuedKey;
  systemKey: IssuedKey;
  otherSystemKey: IssuedKey;
  adminKey: IssuedKey;
}

function makePeople(): People {
  const alice = makeMember('alice');
  const bob = makeMember('bob');
  const admin = makeAdministrator();
  return {
    alice,
    bob,
    admin,
    aliceKey: issueKey(alice.user),
    bobKey: issueKey(bob.user),
    systemKey: issueKey(null),
    otherSystemKey: issueKey(null),
    adminKey: issueKey(admin.user),
  };
}

/** What each caller may do with Alice's records and with the records of `systemKey`. */
interface Expectation {
  label: string;
  headersOf: (people: People) => HeaderMap;
  ownsAlices: boolean;
  ownsSystems: boolean;
}

function actor(
  label: string,
  headersOf: Expectation['headersOf'],
  owns: { alices: boolean; systems: boolean },
): Expectation {
  return { label, headersOf, ownsAlices: owns.alices, ownsSystems: owns.systems };
}

const OWNS_ALICES = { alices: true, systems: false };
const OWNS_SYSTEMS = { alices: false, systems: true };
const OWNS_NOTHING = { alices: false, systems: false };
const OWNS_ALL = { alices: true, systems: true };

const MATRIX: Expectation[] = [
  actor('alice in the console', (p) => p.alice.cookie, OWNS_ALICES),
  actor('alice through her key', (p) => p.aliceKey.headers, OWNS_ALICES),
  actor('bob in the console', (p) => p.bob.cookie, OWNS_NOTHING),
  actor('bob through his key', (p) => p.bobKey.headers, OWNS_NOTHING),
  actor('the producing system key', (p) => p.systemKey.headers, OWNS_SYSTEMS),
  actor('another system key', (p) => p.otherSystemKey.headers, OWNS_NOTHING),
  actor('an administrator in the console', (p) => p.admin.cookie, OWNS_ALL),
  actor('a key owned by an administrator', (p) => p.adminKey.headers, OWNS_ALL),
];

function statusFor(isAllowed: boolean, allowedStatus: number): number {
  return isAllowed ? allowedStatus : 404;
}

interface Records {
  aliceAsset: MediaAssetRow;
  systemAsset: MediaAssetRow;
  aliceJob: string;
  systemJob: string;
}

async function seedRecords(people: People, providerId: string): Promise<Records> {
  return {
    aliceAsset: await storeTestAsset({ owner: { userId: people.alice.user.id, apiKeyId: null } }),
    systemAsset: await storeTestAsset({
      bytes: pngOfLength(300, 9),
      owner: { userId: null, apiKeyId: people.systemKey.id },
    }),
    aliceJob: seedJob(providerId, { userId: people.alice.user.id }),
    systemJob: seedJob(providerId, { apiKeyId: people.systemKey.id }),
  };
}

describe('who may touch assets and jobs (AC-12, AC-10, AC-29)', () => {
  // The accounts are created once (password hashing dominates the runtime); every test gets
  // records of its own, so what one test deletes or cancels cannot affect the next.
  let world: MediaApiWorld;
  let people: People;
  let providerId: string;
  let records: Records;
  beforeAll(() => {
    world = beginMediaApiTest();
    people = makePeople();
    providerId = provisionCapability('ai_video').providerId;
  });
  afterAll(() => world.dispose());
  beforeEach(async () => {
    records = await seedRecords(people, providerId);
  });

  it('never_lets_a_system_level_key_pass_for_an_administrator', () => {
    expect(resolveCaller(people.systemKey.headers)).toMatchObject({
      isAdmin: false,
      isUnscoped: true,
      userId: null,
    });
    expect(resolveCaller(people.adminKey.headers).isAdmin).toBe(true);
    expect(resolveCaller(people.admin.cookie).isAdmin).toBe(true);
  });

  it.each(MATRIX)('answers_a_read_of_an_asset_by_ownership_for_$label', async (actor) => {
    const headers = actor.headersOf(people);

    const alices = await getAsset(records.aliceAsset.id, headers);
    const systems = await getAsset(records.systemAsset.id, headers);

    expect(alices.status).toBe(statusFor(actor.ownsAlices, 200));
    expect(systems.status).toBe(statusFor(actor.ownsSystems, 200));
    await alices.body?.cancel();
    await systems.body?.cancel();
  });

  it.each(MATRIX)('answers_a_delete_of_an_asset_by_ownership_for_$label', async (actor) => {
    const headers = actor.headersOf(people);

    const alices = await removeAsset(records.aliceAsset.id, headers);
    const systems = await removeAsset(records.systemAsset.id, headers);

    expect(alices.status).toBe(statusFor(actor.ownsAlices, 204));
    expect(systems.status).toBe(statusFor(actor.ownsSystems, 204));
  });

  it.each(MATRIX)('answers_a_read_of_a_job_by_ownership_for_$label', async (actor) => {
    const headers = actor.headersOf(people);

    const alices = await getJob(records.aliceJob, headers);
    const systems = await getJob(records.systemJob, headers);

    expect(alices.status).toBe(statusFor(actor.ownsAlices, 200));
    expect(systems.status).toBe(statusFor(actor.ownsSystems, 200));
  });

  it.each(MATRIX)('answers_a_cancel_of_a_job_by_ownership_for_$label', async (actor) => {
    const headers = actor.headersOf(people);

    const alices = await stopJob(records.aliceJob, headers);
    const systems = await stopJob(records.systemJob, headers);

    expect(alices.status).toBe(statusFor(actor.ownsAlices, 202));
    expect(systems.status).toBe(statusFor(actor.ownsSystems, 202));
  });

  it('leaves_the_asset_untouched_when_somebody_else_tries_to_delete_it', async () => {
    const refused = await removeAsset(records.aliceAsset.id, people.systemKey.headers);
    const stillThere = await getAsset(records.aliceAsset.id, people.alice.cookie);

    expect(refused.status).toBe(404);
    expect(stillThere.status).toBe(200);
    await stillThere.body?.cancel();
  });

  it('gives_an_unknown_id_and_somebody_elses_id_the_same_404', async () => {
    const strangers = await getAsset(records.aliceAsset.id, people.bob.cookie);
    const unknown = await getAsset(crypto.randomUUID(), people.bob.cookie);
    const strangerDelete = await removeAsset(records.aliceAsset.id, people.bob.cookie);
    const unknownDelete = await removeAsset(crypto.randomUUID(), people.bob.cookie);
    const strangerJob = await getJob(records.aliceJob, people.bob.cookie);
    const unknownJob = await getJob('no-such-job', people.bob.cookie);

    const refusals = [strangers, unknown, strangerDelete, unknownDelete, strangerJob, unknownJob];
    for (const response of refusals) {
      expect(response.status).toBe(404);
      expect(await readError(response)).toEqual(NOT_FOUND);
    }
  });
});

describe('reading asset bytes (AC-10)', () => {
  let world: MediaApiWorld;
  let alice: Account;
  let asset: MediaAssetRow;
  beforeEach(async () => {
    world = beginMediaApiTest();
    alice = makeMember('alice');
    asset = await storeTestAsset({
      bytes: CONTENT,
      owner: { userId: alice.user.id, apiKeyId: null },
    });
  });
  afterEach(() => world.dispose());

  async function read(range?: string, extra: HeaderMap = {}): Promise<Response> {
    const base = range === undefined ? alice.cookie : { ...alice.cookie, range };
    const headers = { ...base, ...extra };
    return getAsset(asset.id, headers);
  }

  async function bytesOf(response: Response): Promise<Uint8Array> {
    return new Uint8Array(await response.arrayBuffer());
  }

  it('serves_the_whole_file_with_safety_headers_to_a_cookie_only_caller', async () => {
    const response = await read();

    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toBe('image/png');
    expect(response.headers.get('x-content-type-options')).toBe('nosniff');
    expect(response.headers.get('accept-ranges')).toBe('bytes');
    expect(response.headers.get('etag')).toBe(`"${asset.sha256}"`);
    expect(response.headers.get('cache-control')).toBe('private, max-age=3600');
    expect(response.headers.get('content-disposition')).toBe(`inline; filename="${asset.id}.png"`);
    expect(await bytesOf(response)).toEqual(CONTENT);
  });

  it.each([
    ['bytes=0-9', 'bytes 0-9/1000', CONTENT.slice(0, 10)],
    ['bytes=990-', 'bytes 990-999/1000', CONTENT.slice(990)],
    ['bytes=-100', 'bytes 900-999/1000', CONTENT.slice(900)],
    ['bytes=500-5000', 'bytes 500-999/1000', CONTENT.slice(500)],
  ])('answers_%s_with_a_206_and_the_matching_range', async (range, contentRange, expected) => {
    const response = await read(range);

    expect(response.status).toBe(206);
    expect(response.headers.get('content-range')).toBe(contentRange);
    expect(response.headers.get('content-length')).toBe(String(expected.length));
    expect(await bytesOf(response)).toEqual(expected);
  });

  it('answers_a_range_past_the_end_with_a_416_that_names_the_size', async () => {
    const response = await read('bytes=1000-');

    expect(response.status).toBe(416);
    expect(response.headers.get('content-range')).toBe('bytes */1000');
  });

  it.each([
    ['several ranges', 'bytes=0-1,5-9'],
    ['another unit', 'items=0-5'],
    ['garbage', 'bytes=banana'],
    ['an inverted range', 'bytes=9-2'],
  ])('ignores_%s_and_answers_the_whole_file', async (_label, range) => {
    const response = await read(range);

    expect(response.status).toBe(200);
    expect(await bytesOf(response)).toEqual(CONTENT);
  });

  it('ignores_a_range_whose_if_range_names_another_version', async () => {
    const response = await read('bytes=0-9', { 'if-range': '"0000"' });

    expect(response.status).toBe(200);
    expect((await bytesOf(response)).length).toBe(1000);
  });

  it('answers_304_without_a_body_when_the_etag_matches', async () => {
    const response = await read(undefined, { 'if-none-match': `"${asset.sha256}"` });

    expect(response.status).toBe(304);
    expect(response.headers.get('etag')).toBe(`"${asset.sha256}"`);
    expect(await response.text()).toBe('');
  });

  it('answers_404_not_500_when_the_row_exists_but_its_file_is_gone', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    fs.rmSync(absolutePathFor(asset.storage_path));

    const response = await read();

    expect(response.status).toBe(404);
    expect(await readError(response)).toEqual(NOT_FOUND);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining(asset.id));
  });

  it('stops_serving_an_asset_once_its_owner_deleted_it_and_keeps_delete_idempotent', async () => {
    const first = await removeAsset(asset.id, alice.cookie);
    const again = await removeAsset(asset.id, alice.cookie);
    const afterwards = await read();

    expect(first.status).toBe(204);
    expect(await first.text()).toBe('');
    expect(again.status).toBe(204);
    expect(afterwards.status).toBe(404);
  });

  it('answers_404_for_a_deleted_asset_to_somebody_who_never_owned_it', async () => {
    await removeAsset(asset.id, alice.cookie);

    const response = await removeAsset(asset.id, makeMember('bob').cookie);

    expect(response.status).toBe(404);
  });

  it('stops_serving_an_asset_past_its_expiry', async () => {
    execute('UPDATE media_assets SET expires_at = ? WHERE id = ?', [Date.now() - 1000, asset.id]);

    const response = await read();

    expect(response.status).toBe(404);
  });
});
