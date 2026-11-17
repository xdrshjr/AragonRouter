import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import * as capabilitiesRoute from '@/app/api/admin/capabilities/route';
import * as capabilityRoute from '@/app/api/admin/capabilities/[id]/route';
import * as capabilityEventsRoute from '@/app/api/admin/capabilities/[id]/events/route';
import * as grantsRoute from '@/app/api/admin/capabilities/[id]/grants/route';
import * as jobsRoute from '@/app/api/admin/capability-jobs/route';
import * as jobCancelRoute from '@/app/api/admin/capability-jobs/[id]/cancel/route';
import * as presetsRoute from '@/app/api/admin/capability-presets/route';
import * as providersRoute from '@/app/api/admin/capability-providers/route';
import * as providerRoute from '@/app/api/admin/capability-providers/[id]/route';
import * as credentialsRoute from '@/app/api/admin/capability-providers/[id]/credentials/route';
import * as credentialRoute from '@/app/api/admin/capability-providers/[id]/credentials/[credentialId]/route';
import * as credentialTestRoute from '@/app/api/admin/capability-providers/[id]/credentials/[credentialId]/test/route';
import * as bulkRoute from '@/app/api/admin/capability-providers/[id]/credentials/bulk/route';
import * as egressRoute from '@/app/api/admin/capability-providers/[id]/egress/route';
import * as eventsRoute from '@/app/api/admin/capability-providers/[id]/events/route';
import * as providerTestRoute from '@/app/api/admin/capability-providers/[id]/test/route';
import * as quotasRoute from '@/app/api/admin/capability-quotas/route';
import * as assetsRoute from '@/app/api/admin/media-assets/route';
import * as assetRoute from '@/app/api/admin/media-assets/[id]/route';
import * as purgeRoute from '@/app/api/admin/media-assets/purge/route';
import * as memberAssetsRoute from '@/app/api/me/media/assets/route';
import * as memberJobsRoute from '@/app/api/me/media/jobs/route';
import { closeDb, queryOne } from '@/lib/db';
import { readJson } from '../../test-helpers';
import {
  apiRequest,
  beginAdminApiTest,
  memberUserId,
  paramsOf,
  seedAsset,
  seedImageUpstream,
  seedSearchUpstream,
  seedVideoJob,
  seedVideoUpstream,
  type AdminApiWorld,
  type Role,
} from './admin-fixtures';

/**
 * AC-12: every administration endpoint refuses a guest with `401` and a member with `403`
 * before it does anything, and answers the administrator. The matrix also pins that no
 * exported HTTP method of an administration route is missing from it, so a handler added
 * later cannot ship without its guard test.
 */

let world: AdminApiWorld;

beforeEach(() => {
  world = beginAdminApiTest();
});

afterEach(() => {
  world.dispose();
  closeDb();
});

interface GuardCase {
  name: string;
  run: (role: Role) => Promise<Response>;
  /** What the administrator gets, so "the guard let it through" is proven per method. */
  adminStatus: number;
}

interface Arranged {
  providerId: string;
  doomedProviderId: string;
  credentialId: string;
  doomedCredentialId: string;
  jobId: string;
  assetId: string;
}

function arrange(): Arranged {
  const search = seedSearchUpstream();
  const image = seedImageUpstream(1, { name: 'Doomed' });
  const video = seedVideoUpstream();
  return {
    providerId: search.provider.id,
    doomedProviderId: image.provider.id,
    credentialId: search.credentialId,
    doomedCredentialId: image.credentialIds[0] as string,
    jobId: seedVideoJob({ providerId: video.provider.id, credentialId: video.credentialId }),
    assetId: seedAsset({ userId: 'someone' }).id,
  };
}

const ROOT = '/api/admin';
const PROVIDERS = `${ROOT}/capability-providers`;

type Handler = (request: Request, context: never) => Promise<Response>;

interface GuardRequest {
  path: string;
  body?: unknown;
  params?: Record<string, string>;
}

/** One matrix row: `METHOD /route` is both the name and the HTTP method of the request. */
function guard(
  name: string,
  adminStatus: number,
  handler: Handler,
  request: GuardRequest,
): GuardCase {
  const method = name.split(' ')[0] as string;
  return {
    name,
    adminStatus,
    run: (role) =>
      handler(
        apiRequest(method, request.path, { role, body: request.body }),
        paramsOf(request.params ?? {}) as never,
      ),
  };
}

function buildCases(a: Arranged): GuardCase[] {
  const provider = `${PROVIDERS}/${a.providerId}`;
  const doomed = `${PROVIDERS}/${a.doomedProviderId}`;
  const own = { id: a.providerId };
  const ownKey = { id: a.providerId, credentialId: a.credentialId };
  const doomedKey = { id: a.doomedProviderId, credentialId: a.doomedCredentialId };
  const tts = { id: 'tts' };
  // The deletes come last: removing the doomed upstream also removes its credential.
  return [
    guard('GET /capabilities', 200, capabilitiesRoute.GET, { path: `${ROOT}/capabilities` }),
    guard('PATCH /capabilities/{id}', 200, capabilityRoute.PATCH, {
      path: `${ROOT}/capabilities/tts`, body: { enabled: true }, params: tts,
    }),
    guard('GET /capabilities/{id}/events', 200, capabilityEventsRoute.GET, {
      path: `${ROOT}/capabilities/tts/events`, params: tts,
    }),
    guard('GET /capabilities/{id}/grants', 200, grantsRoute.GET, {
      path: `${ROOT}/capabilities/tts/grants`, params: tts,
    }),
    guard('PUT /capabilities/{id}/grants', 200, grantsRoute.PUT, {
      path: `${ROOT}/capabilities/tts/grants`, body: { basic: true }, params: tts,
    }),
    guard('GET /capability-presets', 200, presetsRoute.GET, { path: `${ROOT}/capability-presets` }),
    guard('GET /capability-providers', 200, providersRoute.GET, { path: PROVIDERS }),
    guard('POST /capability-providers', 400, providersRoute.POST, { path: PROVIDERS, body: {} }),
    guard('GET /capability-providers/{id}', 200, providerRoute.GET, {
      path: provider, params: own,
    }),
    guard('PATCH /capability-providers/{id}', 200, providerRoute.PATCH, {
      path: provider, body: {}, params: own,
    }),
    guard('POST /capability-providers/{id}/test', 200, providerTestRoute.POST, {
      path: `${provider}/test`, body: { mode: 'probe' }, params: own,
    }),
    guard('GET /capability-providers/{id}/egress', 200, egressRoute.GET, {
      path: `${provider}/egress`, params: own,
    }),
    guard('PUT /capability-providers/{id}/egress', 200, egressRoute.PUT, {
      path: `${provider}/egress`, body: { mode: 'direct' }, params: own,
    }),
    guard('GET /capability-providers/{id}/credentials', 200, credentialsRoute.GET, {
      path: `${provider}/credentials`, params: own,
    }),
    guard('POST /capability-providers/{id}/credentials', 201, credentialsRoute.POST, {
      path: `${provider}/credentials`, body: { key: 'sk-guard-test-0123456789' }, params: own,
    }),
    guard('POST /capability-providers/{id}/credentials/bulk', 200, bulkRoute.POST, {
      path: `${provider}/credentials/bulk`, body: { action: 'enable', ids: ['x'] }, params: own,
    }),
    guard('PATCH /capability-providers/{id}/credentials/{cid}', 200, credentialRoute.PATCH, {
      path: `${provider}/credentials/${a.credentialId}`, body: {}, params: ownKey,
    }),
    guard('POST /capability-providers/{id}/credentials/{cid}/test', 200, credentialTestRoute.POST, {
      path: `${provider}/credentials/${a.credentialId}/test`, params: ownKey,
    }),
    guard('GET /capability-providers/{id}/events', 200, eventsRoute.GET, {
      path: `${provider}/events`, params: own,
    }),
    guard('GET /capability-jobs', 200, jobsRoute.GET, { path: `${ROOT}/capability-jobs` }),
    guard('POST /capability-jobs/{id}/cancel', 202, jobCancelRoute.POST, {
      path: `${ROOT}/capability-jobs/${a.jobId}/cancel`, params: { id: a.jobId },
    }),
    guard('GET /capability-quotas', 200, quotasRoute.GET, { path: `${ROOT}/capability-quotas` }),
    guard('PUT /capability-quotas', 400, quotasRoute.PUT, {
      path: `${ROOT}/capability-quotas`, body: {},
    }),
    guard('DELETE /capability-quotas', 204, quotasRoute.DELETE, {
      path: `${ROOT}/capability-quotas?scopeType=user&scopeId=x&capabilityId=tts`,
    }),
    guard('GET /media-assets', 200, assetsRoute.GET, { path: `${ROOT}/media-assets` }),
    guard('POST /media-assets/purge', 200, purgeRoute.POST, {
      path: `${ROOT}/media-assets/purge`, body: { dryRun: true },
    }),
    guard('DELETE /media-assets/{id}', 204, assetRoute.DELETE, {
      path: `${ROOT}/media-assets/${a.assetId}`, params: { id: a.assetId },
    }),
    guard('DELETE /capability-providers/{id}/credentials/{cid}', 204, credentialRoute.DELETE, {
      path: `${doomed}/credentials/${a.doomedCredentialId}`, params: doomedKey,
    }),
    guard('DELETE /capability-providers/{id}', 204, providerRoute.DELETE, {
      path: doomed, params: { id: a.doomedProviderId },
    }),
  ];
}

describe('AC-12: the administration surface refuses guests and members', () => {
  it('refuses_every_method_to_a_guest_with_401_and_to_a_member_with_403', async () => {
    const cases = buildCases(arrange());
    const before = queryOne<{ total: number }>('SELECT COUNT(*) AS total FROM capability_events');

    for (const entry of cases) {
      const guest = await entry.run('guest');
      expect([entry.name, guest.status]).toEqual([entry.name, 401]);
      expect(await readJson(guest)).toEqual({ error: { message: 'unauthorized' } });
      const member = await entry.run('member');
      expect([entry.name, member.status]).toEqual([entry.name, 403]);
      expect(await readJson(member)).toEqual({ error: { message: 'forbidden' } });
    }

    // A refusal happens before the handler: nothing was written or probed.
    expect(queryOne('SELECT COUNT(*) AS total FROM capability_events')).toEqual(before);
    expect(world.upstream.calls).toEqual([]);
  });

  it('lets_the_administrator_through_every_method_with_the_documented_status', async () => {
    const cases = buildCases(arrange());

    for (const entry of cases) {
      const response = await entry.run('admin');
      expect([entry.name, response.status]).toEqual([entry.name, entry.adminStatus]);
    }
  });

  it('covers_every_http_method_exported_by_an_administration_route', () => {
    const modules: Array<[string, Record<string, unknown>]> = [
      ['capabilities', capabilitiesRoute],
      ['capabilities/{id}', capabilityRoute],
      ['capabilities/{id}/events', capabilityEventsRoute],
      ['capabilities/{id}/grants', grantsRoute],
      ['capability-presets', presetsRoute],
      ['capability-providers', providersRoute],
      ['capability-providers/{id}', providerRoute],
      ['capability-providers/{id}/test', providerTestRoute],
      ['capability-providers/{id}/egress', egressRoute],
      ['capability-providers/{id}/credentials', credentialsRoute],
      ['capability-providers/{id}/credentials/bulk', bulkRoute],
      ['capability-providers/{id}/credentials/{cid}', credentialRoute],
      ['capability-providers/{id}/credentials/{cid}/test', credentialTestRoute],
      ['capability-providers/{id}/events', eventsRoute],
      ['capability-jobs', jobsRoute],
      ['capability-jobs/{id}/cancel', jobCancelRoute],
      ['capability-quotas', quotasRoute],
      ['media-assets', assetsRoute],
      ['media-assets/{id}', assetRoute],
      ['media-assets/purge', purgeRoute],
    ];
    const covered = new Set(buildCases(arrange()).map((entry) => entry.name));

    for (const [route, exported] of modules) {
      const methods = Object.keys(exported).filter((name) => /^[A-Z]+$/.test(name));
      expect(methods.length, route).toBeGreaterThan(0);
      for (const method of methods) {
        const name = `${method} /${route}`;
        expect(covered.has(name), `${name} has no guard case`).toBe(true);
      }
    }
  });
});

describe('AC-12: the member listings need a session and answer only the caller', () => {
  it('refuses_a_guest_with_401', async () => {
    const jobs = await memberJobsRoute.GET(
      apiRequest('GET', '/api/me/media/jobs', { role: 'guest' }),
    );
    const assets = await memberAssetsRoute.GET(
      apiRequest('GET', '/api/me/media/assets', { role: 'guest' }),
    );

    expect([jobs.status, assets.status]).toEqual([401, 401]);
    expect(await readJson(jobs)).toEqual({ error: { message: 'unauthorized' } });
  });

  it('answers_a_member_with_only_their_own_rows', async () => {
    const mine = memberUserId('member-1');
    const theirs = memberUserId('member-2');
    const video = seedVideoUpstream();
    const jobOf = (userId: string) =>
      seedVideoJob({
        providerId: video.provider.id,
        credentialId: video.credentialId,
        userId,
      });
    const ownJob = jobOf(mine);
    jobOf(theirs);
    const ownAsset = seedAsset({ userId: mine });
    seedAsset({ userId: theirs });

    const jobs = await memberJobsRoute.GET(
      apiRequest('GET', '/api/me/media/jobs', { role: 'member' }),
    );
    const assets = await memberAssetsRoute.GET(
      apiRequest('GET', '/api/me/media/assets', { role: 'member' }),
    );

    const idsOf = async (response: Response): Promise<string[]> =>
      (await readJson<{ data: Array<{ id: string }> }>(response)).data.map((row) => row.id);
    const jobIds = await idsOf(jobs);
    const assetIds = await idsOf(assets);
    expect(jobIds).toEqual([ownJob]);
    expect(assetIds).toEqual([ownAsset.id]);
  });
});
