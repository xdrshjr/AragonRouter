import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import * as capabilitiesRoute from '@/app/api/admin/capabilities/route';
import * as capabilityRoute from '@/app/api/admin/capabilities/[id]/route';
import * as grantsRoute from '@/app/api/admin/capabilities/[id]/grants/route';
import * as presetsRoute from '@/app/api/admin/capability-presets/route';
import { closeDb, queryAll } from '@/lib/db';
import { CAPABILITY_IDS } from '@/lib/media/types';
import type {
  CapabilityAdminDto,
  PresetDto,
} from '@/lib/media/view-types';
import {
  adminUserId,
  apiRequest,
  beginAdminApiTest,
  paramsOf,
  readData,
  readError,
  seedSearchUpstream,
  type AdminApiWorld,
} from './admin-fixtures';

/**
 * Spec 7.3, the capability half of the administration surface: the six-row matrix, the
 * switch and default quota, the tier grants and the preset catalog. Every case drives the
 * real handlers with a real session cookie against an in-memory database.
 */

let world: AdminApiWorld;

beforeEach(() => {
  world = beginAdminApiTest();
});

afterEach(() => {
  world.dispose();
  closeDb();
});

async function patchCapability(id: string, body: unknown): Promise<Response> {
  return capabilityRoute.PATCH(
    apiRequest('PATCH', `/api/admin/capabilities/${id}`, { body }),
    paramsOf({ id }),
  );
}

async function putGrants(id: string, body: unknown): Promise<Response> {
  return grantsRoute.PUT(
    apiRequest('PUT', `/api/admin/capabilities/${id}/grants`, { body }),
    paramsOf({ id }),
  );
}

function eventRows(kind: string): Array<{ detail: string | null; actor: string }> {
  return queryAll<{ detail: string | null; actor: string }>(
    'SELECT detail, actor FROM capability_events WHERE kind = ?',
    [kind],
  );
}

describe('GET /api/admin/capabilities', () => {
  it('returns_the_six_capability_rows_in_the_documented_shape', async () => {
    const response = await capabilitiesRoute.GET(apiRequest('GET', '/api/admin/capabilities'));

    expect(response.status).toBe(200);
    const body = (await response.json()) as { data: CapabilityAdminDto[]; nextCursor?: unknown };
    expect(body.data.map((row) => row.id).sort()).toEqual([...CAPABILITY_IDS].sort());
    expect(body).not.toHaveProperty('nextCursor');
    expect(body.data[0]).toMatchObject({
      enabled: true,
      grants: { basic: true, standard: true, premium: true },
      today: { calls: 0, errors: 0 },
      readiness: { state: 'no_provider' },
      tested: false,
    });
    expect(body.data[0]?.label).toEqual({ en: expect.any(String), zh: expect.any(String) });
  });

  it('reports_a_capability_with_an_enabled_upstream_and_a_key_as_ready_but_untested', async () => {
    seedSearchUpstream();

    const rows = await readData<CapabilityAdminDto[]>(
      await capabilitiesRoute.GET(apiRequest('GET', '/api/admin/capabilities')),
    );

    expect(rows.find((row) => row.id === 'video_search')).toMatchObject({
      readiness: { state: 'ready' },
      tested: false,
    });
  });
});

describe('PATCH /api/admin/capabilities/{id}', () => {
  it('switches_a_capability_off_and_back_on_and_logs_each_change', async () => {
    const off = await patchCapability('tts', { enabled: false });
    expect(off.status).toBe(200);
    expect(await readData<CapabilityAdminDto>(off)).toMatchObject({ id: 'tts', enabled: false });

    const on = await patchCapability('tts', { enabled: true });
    expect(await readData<CapabilityAdminDto>(on)).toMatchObject({ enabled: true });

    const events = eventRows('capability_toggled');
    expect(events).toHaveLength(2);
    expect(events.every((event) => event.actor === `user:${adminUserId()}`)).toBe(true);
  });

  it('changes_the_default_daily_limit', async () => {
    const response = await patchCapability('ai_image', { defaultDailyLimit: 7 });

    expect(await readData<CapabilityAdminDto>(response)).toMatchObject({ defaultDailyLimit: 7 });
    expect(eventRows('quota_changed')).toHaveLength(1);
  });

  it('writes_nothing_when_the_value_is_already_stored', async () => {
    await patchCapability('ai_image', { enabled: true });

    expect(eventRows('capability_toggled')).toHaveLength(0);
  });

  it('rejects_a_default_limit_outside_zero_to_one_hundred_thousand', async () => {
    const response = await patchCapability('ai_image', { defaultDailyLimit: 100_001 });

    expect(response.status).toBe(400);
    expect((await readError(response)).code).toBe('invalid_request');
  });

  it('rejects_a_limit_sent_as_text_and_a_switch_that_is_not_a_boolean', async () => {
    const asText = await patchCapability('ai_image', { defaultDailyLimit: '5' });
    const asString = await patchCapability('ai_image', { enabled: 'yes' });

    expect(asText.status).toBe(400);
    expect(asString.status).toBe(400);
    expect((await readError(asString)).message).toContain('enabled');
  });

  it('leaves_the_switch_alone_when_the_quota_in_the_same_body_is_invalid', async () => {
    const response = await patchCapability('ai_image', {
      enabled: false,
      defaultDailyLimit: 999_999,
    });

    expect(response.status).toBe(400);
    const rows = await readData<CapabilityAdminDto[]>(
      await capabilitiesRoute.GET(apiRequest('GET', '/api/admin/capabilities')),
    );
    expect(rows.find((row) => row.id === 'ai_image')?.enabled).toBe(true);
  });

  it('answers_404_for_an_id_outside_the_six_capabilities', async () => {
    const response = await patchCapability('ai_music', { enabled: false });

    expect(response.status).toBe(404);
    expect((await readError(response)).code).toBe('not_found');
  });

  it('answers_400_for_a_body_that_is_not_json', async () => {
    const response = await capabilityRoute.PATCH(
      apiRequest('PATCH', '/api/admin/capabilities/tts', { body: '{not json' }),
      paramsOf({ id: 'tts' }),
    );

    expect(response.status).toBe(400);
    expect((await readError(response)).code).toBe('invalid_request');
  });
});

describe('GET and PUT /api/admin/capabilities/{id}/grants', () => {
  it('reads_every_tier_as_allowed_until_a_verdict_is_stored', async () => {
    const response = await grantsRoute.GET(
      apiRequest('GET', '/api/admin/capabilities/tts/grants'),
      paramsOf({ id: 'tts' }),
    );

    expect(await readData(response)).toEqual({ basic: true, standard: true, premium: true });
  });

  it('denies_one_tier_and_keeps_the_others_and_logs_the_change', async () => {
    const response = await putGrants('ai_video', { premium: false });

    expect(response.status).toBe(200);
    expect(await readData(response)).toEqual({ basic: true, standard: true, premium: false });
    expect(eventRows('grant_changed')).toEqual([
      { detail: 'tier premium: denied', actor: `user:${adminUserId()}` },
    ]);
    const matrix = await readData<CapabilityAdminDto[]>(
      await capabilitiesRoute.GET(apiRequest('GET', '/api/admin/capabilities')),
    );
    expect(matrix.find((row) => row.id === 'ai_video')?.grants.premium).toBe(false);
  });

  it('rejects_an_unknown_tier_a_non_boolean_verdict_and_an_empty_body', async () => {
    const unknownTier = await putGrants('tts', { basic: false, platinum: true });
    const notBoolean = await putGrants('tts', { basic: 'no' });
    const empty = await putGrants('tts', {});

    expect([unknownTier.status, notBoolean.status, empty.status]).toEqual([400, 400, 400]);
    expect((await readError(unknownTier)).message).toContain('platinum');
    expect(eventRows('grant_changed')).toHaveLength(0);
    const after = await grantsRoute.GET(
      apiRequest('GET', '/api/admin/capabilities/tts/grants'),
      paramsOf({ id: 'tts' }),
    );
    expect(await readData(after)).toEqual({ basic: true, standard: true, premium: true });
  });

  it('answers_404_for_an_unknown_capability_on_both_methods', async () => {
    const read = await grantsRoute.GET(
      apiRequest('GET', '/api/admin/capabilities/nope/grants'),
      paramsOf({ id: 'nope' }),
    );
    const write = await putGrants('nope', { basic: true });

    expect([read.status, write.status]).toEqual([404, 404]);
  });
});

describe('GET /api/admin/capability-presets', () => {
  it('lists_one_preset_per_supported_product_with_the_form_fields', async () => {
    const response = await presetsRoute.GET(apiRequest('GET', '/api/admin/capability-presets'));

    expect(response.status).toBe(200);
    const presets = await readData<PresetDto[]>(response);
    expect(presets.map((preset) => preset.id).sort()).toEqual([
      'ark-seedance',
      'ark-seedream',
      'freesound',
      'pexels',
      'unsplash',
      'volcano-tts',
    ]);
    const unsplash = presets.find((preset) => preset.id === 'unsplash');
    expect(unsplash).toMatchObject({
      capabilityId: 'image_search',
      verifyLevel: 'free',
      assetHostSuffixes: expect.arrayContaining(['images.unsplash.com']),
    });
    expect(unsplash?.probeSummary).toContain('/search/photos');
  });
});
