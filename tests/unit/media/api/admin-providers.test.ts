import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import * as capabilityRoute from '@/app/api/admin/capabilities/[id]/route';
import * as providersRoute from '@/app/api/admin/capability-providers/route';
import * as providerRoute from '@/app/api/admin/capability-providers/[id]/route';
import * as testRoute from '@/app/api/admin/capability-providers/[id]/test/route';
import * as egressRoute from '@/app/api/admin/capability-providers/[id]/egress/route';
import { closeDb, queryAll, queryOne } from '@/lib/db';
import { createAirport } from '@/lib/egress/airports/crud';
import { createCapabilityCredential } from '@/lib/media/credentials/crud';
import { addCredential } from '../pool-fixtures';
import type {
  LiveTestResultDto,
  ProbeResultDto,
  ProviderDto,
} from '@/lib/media/view-types';
import {
  adminUserId,
  apiRequest,
  beginAdminApiTest,
  paramsOf,
  pexelsPage,
  readData,
  readError,
  seedImageUpstream,
  seedSearchUpstream,
  seedVideoJob,
  seedVideoUpstream,
  type AdminApiWorld,
} from './admin-fixtures';

/**
 * Spec 7.3 / 5.10: the upstream list, create, edit, delete, egress binding and the two test
 * depths, through the real handlers.
 */

let world: AdminApiWorld;

beforeEach(() => {
  world = beginAdminApiTest();
});

afterEach(() => {
  world.dispose();
  closeDb();
});

const NEW_IMAGE_UPSTREAM = { capabilityId: 'ai_image', preset: 'ark-seedream', name: 'Primary' };

async function createViaApi(body: Record<string, unknown> = NEW_IMAGE_UPSTREAM): Promise<Response> {
  return providersRoute.POST(apiRequest('POST', '/api/admin/capability-providers', { body }));
}

async function createNamed(name: string): Promise<ProviderDto> {
  return readData<ProviderDto>(await createViaApi({ ...NEW_IMAGE_UPSTREAM, name }));
}

async function getProvider(id: string): Promise<Response> {
  return providerRoute.GET(
    apiRequest('GET', `/api/admin/capability-providers/${id}`),
    paramsOf({ id }),
  );
}

async function patchProvider(id: string, body: unknown): Promise<Response> {
  return providerRoute.PATCH(
    apiRequest('PATCH', `/api/admin/capability-providers/${id}`, { body }),
    paramsOf({ id }),
  );
}

async function testProvider(id: string, body: unknown): Promise<Response> {
  return testRoute.POST(
    apiRequest('POST', `/api/admin/capability-providers/${id}/test`, { body }),
    paramsOf({ id }),
  );
}

describe('POST /api/admin/capability-providers', () => {
  it('creates_an_upstream_and_answers_201_with_the_full_dto', async () => {
    const response = await createViaApi({ ...NEW_IMAGE_UPSTREAM, enabled: false });

    expect(response.status).toBe(201);
    expect(await readData<ProviderDto>(response)).toMatchObject({
      capabilityId: 'ai_image',
      preset: 'ark-seedream',
      name: 'Primary',
      enabled: false,
      position: 0,
      keyStrategy: 'failover',
      pool: { total: 0, available: 0, cooling: 0, failed: 0, disabled: 0, expired: 0 },
      egress: { mode: 'direct', airportCount: 0, pinnedNodeName: null },
      liveJobs: 0,
      lastTest: null,
      lastLive: null,
    });
  });

  it('answers_409_conflict_for_a_name_taken_in_the_capability_ignoring_case', async () => {
    await createViaApi();

    const response = await createViaApi({ ...NEW_IMAGE_UPSTREAM, name: 'PRIMARY' });

    expect(response.status).toBe(409);
    expect((await readError(response)).code).toBe('conflict');
  });

  it('answers_400_for_an_unknown_preset_a_foreign_preset_and_a_plain_http_base_url', async () => {
    const unknownPreset = await createViaApi({ ...NEW_IMAGE_UPSTREAM, preset: 'midjourney' });
    const foreignPreset = await createViaApi({ ...NEW_IMAGE_UPSTREAM, preset: 'pexels' });
    const plainHttp = await createViaApi({ ...NEW_IMAGE_UPSTREAM, baseUrl: 'http://ark.example' });

    expect([unknownPreset.status, foreignPreset.status, plainHttp.status]).toEqual([400, 400, 400]);
    expect((await readError(plainHttp)).code).toBe('invalid_request');
  });

  it('answers_400_for_a_missing_body_and_for_a_non_object_body', async () => {
    const missing = await providersRoute.POST(
      apiRequest('POST', '/api/admin/capability-providers'),
    );
    const array = await createViaApi([] as unknown as Record<string, unknown>);

    expect([missing.status, array.status]).toEqual([400, 400]);
  });
});

describe('GET /api/admin/capability-providers', () => {
  it('lists_pool_counters_egress_and_live_jobs_of_every_upstream', async () => {
    const { provider, credentialIds } = seedImageUpstream(2);
    addCredential(provider.id, 'extra', { enabled: false });
    const { provider: video, credentialId } = seedVideoUpstream();
    for (const status of ['running', 'queued', 'succeeded'] as const) {
      seedVideoJob({ providerId: video.id, credentialId, status });
    }

    const response = await providersRoute.GET(
      apiRequest('GET', '/api/admin/capability-providers'),
    );

    expect(response.status).toBe(200);
    const rows = await readData<ProviderDto[]>(response);
    expect(rows).toHaveLength(2);
    const image = rows.find((row) => row.id === provider.id);
    expect(image?.pool).toMatchObject({ total: 3, available: 2, disabled: 1 });
    expect(credentialIds).toHaveLength(2);
    expect(rows.find((row) => row.id === video.id)?.liveJobs).toBe(2);
  });

  it('narrows_the_list_to_one_capability_and_rejects_an_unknown_one', async () => {
    seedImageUpstream();
    seedSearchUpstream();

    const narrowed = await providersRoute.GET(
      apiRequest('GET', '/api/admin/capability-providers?capabilityId=video_search'),
    );
    const unknown = await providersRoute.GET(
      apiRequest('GET', '/api/admin/capability-providers?capabilityId=ai_music'),
    );

    expect((await readData<ProviderDto[]>(narrowed)).map((row) => row.capabilityId)).toEqual([
      'video_search',
    ]);
    expect(unknown.status).toBe(400);
  });

  it('answers_404_not_found_for_an_unknown_id', async () => {
    const response = await getProvider('missing');

    expect(response.status).toBe(404);
    expect((await readError(response)).code).toBe('not_found');
  });
});

describe('PATCH /api/admin/capability-providers/{id}', () => {
  it('renames_disables_and_reorders_an_upstream', async () => {
    const first = await createNamed('A');
    const second = await createNamed('B');

    const response = await patchProvider(second.id, { name: 'B2', enabled: false, position: 0 });

    expect(response.status).toBe(200);
    expect(await readData<ProviderDto>(response)).toMatchObject({
      name: 'B2',
      enabled: false,
      position: 0,
    });
    expect((await readData<ProviderDto>(await getProvider(first.id))).position).toBe(1);
  });

  it('clears_the_earlier_test_results_when_the_endpoint_changes', async () => {
    const { provider } = seedSearchUpstream();
    await testProvider(provider.id, { mode: 'probe' });
    expect((await readData<ProviderDto>(await getProvider(provider.id))).lastTest).not.toBeNull();

    const response = await patchProvider(provider.id, { baseUrl: 'https://pexels.example.com' });

    expect((await readData<ProviderDto>(response)).lastTest).toBeNull();
  });

  it('answers_409_for_a_duplicate_name_and_400_for_a_bad_timeout', async () => {
    await createViaApi({ ...NEW_IMAGE_UPSTREAM, name: 'A' });
    const second = await createNamed('B');

    const duplicate = await patchProvider(second.id, { name: 'a' });
    const badTimeout = await patchProvider(second.id, { timeoutMs: 5 });

    expect(duplicate.status).toBe(409);
    expect(badTimeout.status).toBe(400);
  });

  it('answers_404_for_an_unknown_id', async () => {
    expect((await patchProvider('missing', { name: 'x' })).status).toBe(404);
  });
});

describe('DELETE /api/admin/capability-providers/{id}', () => {
  it('answers_204_removes_the_pool_and_cancels_the_live_jobs', async () => {
    const { provider: video, credentialId } = seedVideoUpstream();
    const running = seedVideoJob({ providerId: video.id, credentialId, status: 'running' });
    const done = seedVideoJob({ providerId: video.id, credentialId, status: 'succeeded' });

    const response = await providerRoute.DELETE(
      apiRequest('DELETE', `/api/admin/capability-providers/${video.id}`),
      paramsOf({ id: video.id }),
    );

    expect(response.status).toBe(204);
    expect(await response.text()).toBe('');
    expect((await getProvider(video.id)).status).toBe(404);
    const status = (id: string) =>
      queryOne<{ status: string }>('SELECT status FROM media_jobs WHERE id = ?', [id])?.status;
    expect(status(running)).toBe('cancelled');
    expect(status(done)).toBe('succeeded');
    const orphans = queryAll('SELECT id FROM capability_credentials WHERE provider_id = ?', [
      video.id,
    ]);
    expect(orphans).toEqual([]);
    const removed = queryAll<{ detail: string }>(
      "SELECT detail FROM capability_events WHERE kind = 'provider_removed'",
    );
    expect(removed[0]?.detail).toContain('1 jobs cancelled');
  });

  it('answers_404_for_an_unknown_id', async () => {
    const response = await providerRoute.DELETE(
      apiRequest('DELETE', '/api/admin/capability-providers/missing'),
      paramsOf({ id: 'missing' }),
    );

    expect(response.status).toBe(404);
  });
});

describe('GET and PUT /api/admin/capability-providers/{id}/egress', () => {
  async function putEgress(id: string, body: unknown): Promise<Response> {
    return egressRoute.PUT(
      apiRequest('PUT', `/api/admin/capability-providers/${id}/egress`, { body }),
      paramsOf({ id }),
    );
  }

  it('reads_an_unbound_upstream_as_direct', async () => {
    const { provider } = seedSearchUpstream();

    const response = await egressRoute.GET(
      apiRequest('GET', `/api/admin/capability-providers/${provider.id}/egress`),
      paramsOf({ id: provider.id }),
    );

    expect(response.status).toBe(200);
    expect(await readData(response)).toMatchObject({
      providerId: provider.id,
      mode: 'direct',
      airports: [],
      allowDirectFallback: false,
    });
  });

  it('binds_an_airport_and_shows_up_in_the_list_summary_and_the_timeline', async () => {
    const { provider } = seedSearchUpstream();
    const airport = createAirport({
      name: 'Alpha',
      subscriptionUrl: 'https://sub.example.invalid/link?token=fake',
    });

    const response = await putEgress(provider.id, {
      mode: 'airport',
      strategy: 'round-robin',
      airportIds: [airport.id],
    });

    expect(response.status).toBe(200);
    expect(await readData(response)).toMatchObject({
      mode: 'airport',
      airports: [{ id: airport.id, name: 'Alpha' }],
    });
    const listed = await readData<ProviderDto[]>(
      await providersRoute.GET(apiRequest('GET', '/api/admin/capability-providers')),
    );
    expect(listed[0]?.egress).toMatchObject({ mode: 'airport', airportCount: 1 });
    const events = queryAll<{ detail: string; actor: string }>(
      "SELECT detail, actor FROM capability_events WHERE kind = 'provider_updated'",
    );
    expect(events).toEqual([{ detail: 'egress airport', actor: `user:${adminUserId()}` }]);
  });

  it('refuses_airport_mode_without_an_airport_as_400', async () => {
    const { provider } = seedSearchUpstream();

    const response = await putEgress(provider.id, { mode: 'airport', airportIds: [] });

    expect(response.status).toBe(400);
  });

  it.each([
    ['an_unknown_mode', { mode: 'bogus' }],
    ['a_non_list_of_airports', { mode: 'airport', airportIds: 5 }],
    ['an_airport_id_that_is_not_text', { mode: 'airport', airportIds: [7] }],
  ])('refuses_%s_as_400_not_a_server_error', async (_name, body) => {
    const { provider } = seedSearchUpstream();

    const response = await putEgress(provider.id, body);

    expect(response.status).toBe(400);
  });

  it('answers_404_for_an_unknown_upstream_on_both_methods', async () => {
    const read = await egressRoute.GET(
      apiRequest('GET', '/api/admin/capability-providers/nope/egress'),
      paramsOf({ id: 'nope' }),
    );
    const write = await putEgress('nope', { mode: 'direct' });

    expect([read.status, write.status]).toEqual([404, 404]);
  });
});

describe('POST /api/admin/capability-providers/{id}/test', () => {
  it('probes_with_the_first_key_stores_lastTest_and_answers_the_probe_envelope', async () => {
    const { provider } = seedSearchUpstream();
    world.upstream.answer = () => pexelsPage();

    const response = await testProvider(provider.id, { mode: 'probe' });

    expect(response.status).toBe(200);
    expect(await readData<ProbeResultDto>(response)).toMatchObject({
      outcome: 'ok',
      httpStatus: 200,
      reason: expect.any(String),
      egressNodeName: null,
    });
    const after = await readData<ProviderDto>(await getProvider(provider.id));
    expect(after.lastTest).toMatchObject({ outcome: 'ok' });
    expect(world.upstream.calls[0]?.host).toBe('api.pexels.com');
  });

  it('probes_an_upstream_that_is_not_enabled_under_a_capability_that_is_switched_off', async () => {
    const { provider } = seedSearchUpstream({ enabled: false });
    const switchedOff = await capabilityRoute.PATCH(
      apiRequest('PATCH', '/api/admin/capabilities/video_search', { body: { enabled: false } }),
      paramsOf({ id: 'video_search' }),
    );
    expect(switchedOff.status).toBe(200);

    const response = await testProvider(provider.id, { mode: 'probe' });

    expect(response.status).toBe(200);
    expect((await readData<ProbeResultDto>(response)).outcome).toBe('ok');
  });

  it('reports_a_rejected_key_as_an_outcome_not_as_an_error_status', async () => {
    const { provider } = seedSearchUpstream();
    world.upstream.answer = () => new Response('denied', { status: 401 });

    const response = await testProvider(provider.id, { mode: 'probe' });

    expect(response.status).toBe(200);
    expect(await readData<ProbeResultDto>(response)).toMatchObject({
      outcome: 'invalid_credentials',
      httpStatus: 401,
    });
  });

  it('answers_400_no_credential_for_an_empty_pool', async () => {
    const created = await readData<ProviderDto>(await createViaApi());

    const response = await testProvider(created.id, { mode: 'probe' });

    expect(response.status).toBe(400);
    expect((await readError(response)).code).toBe('no_credential');
  });

  it('answers_429_probe_throttled_with_a_retry_after_for_a_second_probe_of_one_key', async () => {
    process.env.MEDIA_PROBE_THROTTLE_MS = '60000';
    const { provider } = seedSearchUpstream();
    expect((await testProvider(provider.id, { mode: 'probe' })).status).toBe(200);

    const again = await testProvider(provider.id, { mode: 'probe' });

    expect(again.status).toBe(429);
    expect((await readError(again)).code).toBe('probe_throttled');
    expect(Number(again.headers.get('retry-after'))).toBeGreaterThan(0);
  });

  it('answers_400_for_a_missing_or_unknown_mode_and_a_mistyped_field', async () => {
    const { provider } = seedSearchUpstream();

    const missing = await testProvider(provider.id, {});
    const unknown = await testProvider(provider.id, { mode: 'deep' });
    const mistyped = await testProvider(provider.id, { mode: 'live', confirmBilled: 'yes' });

    expect([missing.status, unknown.status, mistyped.status]).toEqual([400, 400, 400]);
    expect((await readError(unknown)).message).toContain('mode');
  });

  it('answers_404_for_an_unknown_upstream_and_for_a_credential_of_another_upstream', async () => {
    const { provider } = seedSearchUpstream();
    const other = seedImageUpstream(1);

    const unknownUpstream = await testProvider('missing', { mode: 'probe' });
    const foreignKey = await testProvider(provider.id, {
      mode: 'probe',
      credentialId: other.credentialIds[0],
    });

    expect([unknownUpstream.status, foreignKey.status]).toEqual([404, 404]);
  });

  it('refuses_a_billed_live_test_without_confirmBilled_and_calls_nothing', async () => {
    const { provider } = seedImageUpstream(1);

    const response = await testProvider(provider.id, { mode: 'live' });

    expect(response.status).toBe(400);
    expect((await readError(response)).code).toBe('confirm_required');
    expect(world.upstream.calls).toEqual([]);
  });

  it('runs_a_free_live_test_without_confirmation_and_returns_the_preview_envelope', async () => {
    const { provider, credentialId } = seedSearchUpstream();
    world.upstream.answer = () => pexelsPage();

    const response = await testProvider(provider.id, { mode: 'live', credentialId });

    expect(response.status).toBe(200);
    const result = await readData<LiveTestResultDto>(response);
    expect(result).toMatchObject({ ok: true, outcome: 'ok', failure: null, error: null });
    expect(result.preview?.items).toHaveLength(1);
    expect(result.credentialLabel).toEqual(expect.any(String));
    const after = await readData<ProviderDto>(await getProvider(provider.id));
    expect(after.lastLive).toMatchObject({ ok: true });
  });

  it('reports_a_failed_live_sample_as_ok_false_in_a_200_not_as_an_http_error', async () => {
    const { provider } = seedSearchUpstream();
    world.upstream.answer = () => new Response('denied', { status: 401 });

    const response = await testProvider(provider.id, { mode: 'live' });

    expect(response.status).toBe(200);
    expect(await readData<LiveTestResultDto>(response)).toMatchObject({
      ok: false,
      outcome: 'invalid_credentials',
      preview: null,
      error: { code: expect.any(String), message: expect.any(String) },
    });
  });

  it('writes_one_log_row_for_the_live_test_owned_by_the_administrator', async () => {
    const { provider } = seedSearchUpstream();
    world.upstream.answer = () => pexelsPage();

    await testProvider(provider.id, { mode: 'live' });

    const rows = queryAll<{ user_id: string; api_key_id: string | null; protocol: string }>(
      'SELECT user_id, api_key_id, protocol FROM request_logs WHERE capability = ?',
      ['video_search'],
    );
    expect(rows).toEqual([{ user_id: adminUserId(), api_key_id: null, protocol: 'media' }]);
  });
});
