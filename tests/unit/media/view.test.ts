import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { execute } from '@/lib/db';
import { emptyPoolCounts, getCredential, summarizePool } from '@/lib/media/credentials/repository';
import type { CapabilityEventPublic } from '@/lib/media/credentials/events';
import {
  setCapabilityDefaultLimit,
  setCapabilityEnabled,
  setCapabilityGrant,
} from '@/lib/media/catalog';
import { logMediaRequest } from '@/lib/media/logging';
import { getPreset } from '@/lib/media/presets';
import { quotaScopeOf, reserveQuota } from '@/lib/media/quota';
import { updateProvider } from '@/lib/media/providers/crud';
import { getProvider } from '@/lib/media/providers/repository';
import {
  credentialStateOf,
  describeAdminAsset,
  describeAsset,
  describeCapabilitiesFor,
  describeCapabilitiesForAdmin,
  describeCredential,
  describeCredentialSummary,
  describeEvent,
  describeJob,
  describePreset,
  describeProvider,
  describeQuotaOverride,
} from '@/lib/media/view';
import { CAPABILITY_IDS } from '@/lib/media/types';
import type { MediaAssetRow, MediaJobRow } from '@/lib/media/types';
import { ADMIN_CONTEXT, addCredential, patchCredential } from './pool-fixtures';
import {
  NOW,
  adminCaller,
  memberCaller,
  memberKeyCaller,
  systemKeyCaller,
} from './caller-fixtures';
import { assetRow } from './assets/fixtures';
import {
  HOST,
  closeWorld,
  imageProviderAt,
  openWorld,
  speechProviderAt,
  unsplashProviderAt,
  type GatewayWorld,
} from './gateway/gateway-fixtures';

const DIRECT_EGRESS = {
  mode: 'direct',
  strategy: 'round-robin',
  airportCount: 0,
  pinnedNodeName: null,
  allowDirectFallback: false,
} as const;

function jobRow(overrides: Partial<MediaJobRow> = {}): MediaJobRow {
  return {
    id: 'job-1',
    capability_id: 'ai_video',
    provider_id: 'provider-secret-1',
    credential_id: 'credential-secret-1',
    user_id: 'user-1',
    api_key_id: 'key-1',
    status: 'running',
    phase: 'generating',
    upstream_task_id: 'upstream-task-secret',
    model: 'doubao-seedance-2-0-260128',
    params_json: JSON.stringify({
      prompt: 'a calm lake at sunrise',
      duration: 5,
      resolution: '720p',
      aspectRatio: '16:9',
      mode: 'description',
    }),
    attempts: 1,
    poll_count: 3,
    next_poll_at: NOW + 1000,
    last_polled_at: NOW,
    deadline_at: NOW + 900_000,
    asset_id: null,
    error_code: null,
    error_message: null,
    origin: 'api',
    created_at: NOW - 5000,
    updated_at: NOW,
    finished_at: null,
    ...overrides,
  };
}

describe('asset views', () => {
  it('maps_an_asset_to_the_member_shape_without_storage_details', () => {
    const row = assetRow({
      id: 'asset-9',
      width: 640,
      height: 480,
      duration_ms: 2500,
      title: 'a title',
      expires_at: NOW + 1000,
      attribution_json: JSON.stringify({
        source: 'unsplash',
        text: 'Photo by Ann',
        url: 'https://unsplash.com/@ann',
      }),
    });

    const dto = describeAsset(row);

    expect(dto).toEqual({
      id: 'asset-9',
      kind: 'image',
      mime: 'image/png',
      bytes: 100,
      width: 640,
      height: 480,
      durationMs: 2500,
      url: '/api/v1/media/assets/asset-9',
      title: 'a title',
      origin: 'generated',
      createdAt: row.created_at,
      expiresAt: NOW + 1000,
      attribution: { source: 'unsplash', text: 'Photo by Ann', url: 'https://unsplash.com/@ann' },
    });
    const text = JSON.stringify(dto);
    for (const hidden of [row.sha256, row.storage_path, 'user-1']) {
      expect(text).not.toContain(hidden);
    }
  });

  it.each([
    ['malformed_json', '{not json'],
    ['json_without_a_source', JSON.stringify({ text: 'x' })],
    ['a_json_that_is_not_an_object', '"unsplash"'],
  ])('drops_an_attribution_that_is_%s', (_name, json) => {
    expect(describeAsset(assetRow({ attribution_json: json })).attribution).toBeNull();
  });

  it('fills_missing_credit_parts_with_empty_text', () => {
    const dto = describeAsset(
      assetRow({ attribution_json: JSON.stringify({ source: 'pexels', text: 7, url: null }) }),
    );

    expect(dto.attribution).toEqual({ source: 'pexels', text: '', url: '' });
  });

  it('keeps_a_missing_expiry_as_null', () => {
    expect(describeAsset(assetRow({ expires_at: null })).expiresAt).toBeNull();
  });

  it('adds_the_owner_and_the_deleted_flag_for_the_admin_table', () => {
    const live: MediaAssetRow = assetRow({
      user_id: 'user-7',
      owner_api_key_id: 'key-7',
      provider_id: 'p-1',
    });
    const gone: MediaAssetRow = assetRow({ deleted_at: NOW });

    expect(describeAdminAsset(live)).toMatchObject({
      userId: 'user-7',
      ownerApiKeyId: 'key-7',
      capabilityId: 'ai_image',
      providerId: 'p-1',
      deleted: false,
    });
    expect(describeAdminAsset(gone).deleted).toBe(true);
    expect(Object.keys(describeAdminAsset(live))).not.toContain('storage_path');
    expect(Object.keys(describeAdminAsset(live))).not.toContain('sha256');
  });
});

describe('job views', () => {
  it('shows_the_owner_the_prompt_and_nothing_internal', () => {
    const dto = describeJob(jobRow(), { forAdmin: false });

    expect(dto).toMatchObject({
      id: 'job-1',
      capability: 'ai_video',
      status: 'running',
      phase: 'generating',
      model: 'doubao-seedance-2-0-260128',
      params: {
        prompt: 'a calm lake at sunrise',
        promptChars: 22,
        duration: 5,
        resolution: '720p',
        aspectRatio: '16:9',
        mode: 'description',
      },
      error: null,
      asset: null,
      deadlineAt: NOW + 900_000,
      finishedAt: null,
    });
    const text = JSON.stringify(dto);
    const hiddenValues = [
      'upstream-task-secret',
      'credential-secret-1',
      'provider-secret-1',
      'key-1',
    ];
    for (const hidden of hiddenValues) {
      expect(text).not.toContain(hidden);
    }
    expect(Object.keys(dto)).not.toContain('userId');
    expect(Object.keys(dto)).not.toContain('providerId');
  });

  it('hides_the_prompt_from_the_admin_view_but_keeps_its_length_and_adds_the_owner', () => {
    const dto = describeJob(jobRow(), { forAdmin: true });

    expect(dto.params.prompt).toBeUndefined();
    expect('prompt' in dto.params).toBe(false);
    expect(dto.params.promptChars).toBe(22);
    expect(JSON.stringify(dto)).not.toContain('a calm lake');
    expect(dto).toMatchObject({
      userId: 'user-1',
      apiKeyId: 'key-1',
      providerId: 'provider-secret-1',
      origin: 'api',
    });
    expect(JSON.stringify(dto)).not.toContain('upstream-task-secret');
  });

  it('reports_the_task_level_error_and_the_asset_of_a_finished_job', () => {
    const asset = assetRow({ kind: 'video', mime: 'video/mp4' });
    const finished = describeJob(
      jobRow({ status: 'succeeded', phase: 'ready', asset_id: asset.id, finished_at: NOW }),
      { forAdmin: false, asset },
    );
    const failed = describeJob(
      jobRow({
        status: 'failed',
        phase: null,
        error_code: 'upstream_generation_failed',
        error_message: 'the upstream task failed',
      }),
      { forAdmin: false },
    );

    expect(finished.asset?.url).toBe(`/api/v1/media/assets/${asset.id}`);
    expect(finished.finishedAt).toBe(NOW);
    expect(failed.error).toEqual({
      code: 'upstream_generation_failed',
      message: 'the upstream task failed',
    });
  });

  it.each([
    ['unreadable_json', '{nope'],
    ['a_json_array', '[1,2]'],
    ['a_json_null', 'null'],
    ['wrong_value_types', JSON.stringify({ prompt: 5, duration: 'long', resolution: 720 })],
  ])('survives_a_params_column_that_is_%s', (_name, params) => {
    const dto = describeJob(jobRow({ params_json: params }), { forAdmin: false });

    expect(dto.params).toEqual({
      prompt: '',
      promptChars: 0,
      duration: null,
      resolution: null,
      aspectRatio: null,
      mode: null,
    });
  });
});

describe('credential views', () => {
  let world: GatewayWorld;

  beforeEach(() => {
    world = openWorld();
  });

  afterEach(() => {
    closeWorld(world);
  });

  function stateOf(
    columns: Parameters<typeof patchCredential>[1],
    now = NOW,
  ): ReturnType<typeof credentialStateOf> {
    const provider = imageProviderAt(HOST.primary, { name: `p-${Math.random()}` });
    const credential = addCredential(provider.id, 'a');
    patchCredential(credential.id, columns);
    return credentialStateOf(getCredential(credential.id)!, now);
  }

  it.each([
    ['a_switched_off_key_that_is_also_invalid', { enabled: 0, health: 'invalid' }, 'disabled'],
    ['an_expired_key_that_is_also_invalid', { expires_at: NOW - 1, health: 'invalid' }, 'expired'],
    ['a_key_that_expires_exactly_now', { expires_at: NOW }, 'expired'],
    ['a_key_that_expires_later', { expires_at: NOW + 1 }, 'available'],
    ['an_invalid_key_still_cooling', { health: 'invalid', cooldown_until: NOW + 1000 }, 'invalid'],
    ['an_invalid_key_cooled_down', { health: 'invalid', cooldown_until: NOW - 1 }, 'invalid'],
    ['an_exhausted_key', { health: 'exhausted', cooldown_until: NOW + 1000 }, 'exhausted'],
    ['a_healthy_key_in_a_cooldown', { health: 'ok', cooldown_until: NOW + 1000 }, 'cooling'],
    [
      'a_rate_limited_key_cooling',
      { health: 'rate_limited', cooldown_until: NOW + 1000 },
      'cooling',
    ],
    [
      'a_rate_limited_key_not_cooling',
      { health: 'rate_limited', cooldown_until: null },
      'available',
    ],
    ['a_cooldown_that_ends_exactly_now', { health: 'ok', cooldown_until: NOW }, 'available'],
    ['a_key_never_used', { health: 'unknown' }, 'available'],
    ['a_healthy_key', { health: 'ok' }, 'available'],
  ])('files_%s_as_%s', (_name, columns, expected) => {
    expect(stateOf(columns)).toBe(expected);
  });

  it('describes_a_credential_without_its_ciphertext_or_fingerprint', () => {
    const provider = imageProviderAt(HOST.primary);
    const credential = addCredential(provider.id, 'secret-tag');
    patchCredential(credential.id, {
      health: 'ok',
      last_error: 'earlier trouble',
      last_status: 429,
    });

    const dto = describeCredential(getCredential(credential.id)!, NOW);

    expect(dto).toMatchObject({
      id: credential.id,
      providerId: provider.id,
      keyHint: credential.key_hint,
      enabled: true,
      health: 'ok',
      state: 'available',
      lastStatus: 429,
      lastError: 'earlier trouble',
      cooldownUntil: null,
      expiresAt: null,
      rpmLimit: null,
    });
    const text = JSON.stringify(dto);
    expect(text).not.toContain('key_enc');
    expect(text).not.toContain('key_fingerprint');
    expect(text).not.toContain('secret-tag');
  });

  it('copies_the_pool_counters_to_the_filter_bar', () => {
    const counts = {
      total: 10,
      available: 4,
      cooling: 2,
      invalid: 1,
      exhausted: 1,
      disabled: 1,
      expired: 1,
      failed: 2,
    };

    expect(describeCredentialSummary({ ...emptyPoolCounts(), ...counts })).toEqual(counts);
  });
});

describe('upstream, preset, event and quota views', () => {
  let world: GatewayWorld;

  beforeEach(() => {
    world = openWorld();
  });

  afterEach(() => {
    closeWorld(world);
  });

  it('describes_an_upstream_with_its_pool_egress_and_badges', () => {
    const provider = imageProviderAt(HOST.primary, { timeoutMs: 30_000 });
    addCredential(provider.id, 'a');
    updateProvider(provider.id, { name: 'Renamed' }, ADMIN_CONTEXT);
    const row = getProvider(provider.id)!;

    const dto = describeProvider(row, {
      pool: summarizePool(provider.id),
      egress: DIRECT_EGRESS,
      liveJobs: 2,
    });

    expect(dto).toMatchObject({
      id: provider.id,
      capabilityId: 'ai_image',
      preset: 'ark-seedream',
      name: 'Renamed',
      baseUrl: HOST.primary,
      enabled: true,
      timeoutMs: 30_000,
      keyStrategy: 'failover',
      liveJobs: 2,
      lastTest: null,
      lastLive: null,
      egress: { mode: 'direct' },
    });
    expect(dto.pool.total).toBe(1);
    expect(dto.params).toEqual({ defaultModel: 'doubao-seedream-5-0-260128' });
  });

  it('reports_the_last_probe_and_the_last_live_test_when_there_are_some', () => {
    const provider = imageProviderAt(HOST.primary);
    const row = {
      ...getProvider(provider.id)!,
      last_test_outcome: 'rate_limited' as const,
      last_test_at: NOW,
      last_test_latency_ms: 120,
      last_test_reason: 'slow down',
      last_live_ok: 0,
      last_live_at: NOW + 5,
    };

    const dto = describeProvider(row, {
      pool: summarizePool(provider.id),
      egress: DIRECT_EGRESS,
      liveJobs: 0,
    });

    expect(dto.lastTest).toEqual({
      outcome: 'rate_limited',
      at: NOW,
      latencyMs: 120,
      reason: 'slow down',
    });
    expect(dto.lastLive).toEqual({ ok: false, at: NOW + 5 });
  });

  it.each([
    ['unsplash', 'GET /search/photos'],
    ['volcano-tts', 'Synthesises one character (a billed minimal call)'],
  ])('summarises_the_probe_of_%s_without_a_url', (presetId, summary) => {
    const dto = describePreset(getPreset(presetId)!);

    expect(dto.probeSummary).toBe(summary);
    expect(dto.id).toBe(presetId);
    expect(dto.label.en.length).toBeGreaterThan(0);
  });

  it('lists_the_cdn_hosts_and_the_form_fields_of_a_preset', () => {
    const dto = describePreset(getPreset('ark-seedance')!);

    expect(dto.params.map((field) => field.name)).toEqual([
      'defaultModel',
      'customModel',
      'customProfile',
    ]);
    const unsplash = describePreset(getPreset('unsplash')!);
    expect(unsplash.assetHostSuffixes).toContain('images.unsplash.com');
  });

  it('turns_the_event_timestamp_into_epoch_milliseconds', () => {
    const event: CapabilityEventPublic = {
      id: 'e1',
      capabilityId: 'ai_image',
      providerId: 'p1',
      credentialId: 'c1',
      label: 'key',
      kind: 'health_changed',
      fromHealth: 'ok',
      toHealth: 'invalid',
      status: 401,
      detail: 'x',
      actor: 'system:traffic',
      createdAt: new Date(NOW).toISOString(),
    };

    expect(describeEvent(event)).toMatchObject({ id: 'e1', createdAt: NOW, toHealth: 'invalid' });
  });

  it('labels_a_quota_override_with_the_scope_and_the_usage', () => {
    const dto = describeQuotaOverride(
      {
        scope: { scopeType: 'user', scopeId: 'user-1' },
        capabilityId: 'tts',
        dailyLimit: 0,
        used: 3,
        updatedAt: NOW,
      },
      'Test Member',
    );

    expect(dto).toEqual({
      scopeType: 'user',
      scopeId: 'user-1',
      scopeLabel: 'Test Member',
      capabilityId: 'tts',
      dailyLimit: 0,
      usedToday: 3,
    });
  });
});

describe('the capability list a client sees', () => {
  let world: GatewayWorld;

  beforeEach(() => {
    world = openWorld();
  });

  afterEach(() => {
    closeWorld(world);
  });

  function readyImage(): void {
    addCredential(imageProviderAt(HOST.primary, { name: 'SECRET-UPSTREAM-NAME' }).id, 'secret-tag');
  }

  function byId(dtos: ReturnType<typeof describeCapabilitiesFor>, id: string) {
    const found = dtos.find((dto) => dto.id === id);
    if (!found) throw new Error(`capability ${id} is missing`);
    return found;
  }

  it('lists_the_six_capabilities_in_seed_order', () => {
    const dtos = describeCapabilitiesFor(memberCaller(), NOW);

    expect(dtos.map((dto) => dto.id)).toEqual([...CAPABILITY_IDS]);
    expect(byId(dtos, 'ai_video')).toMatchObject({ kind: 'async' });
    expect(byId(dtos, 'tts')).toMatchObject({ kind: 'stream' });
  });

  it('reports_every_capability_as_not_configured_before_any_upstream_exists', () => {
    for (const dto of describeCapabilitiesFor(memberCaller(), NOW)) {
      expect(dto).toMatchObject({
        enabled: true,
        available: false,
        unavailableReason: 'capability_not_configured',
      });
    }
  });

  it('reports_a_configured_capability_as_available_with_its_limits_and_quota', () => {
    readyImage();
    setCapabilityDefaultLimit('ai_image', 20, 'test');

    const dto = byId(describeCapabilitiesFor(memberCaller(), NOW), 'ai_image');

    expect(dto).toMatchObject({ available: true, unavailableReason: null, enabled: true });
    expect(dto.quota).toMatchObject({ unit: 'image', dailyLimit: 20, used: 0, remaining: 20 });
    expect(dto.quota.resetsAt).toBeGreaterThan(NOW);
    expect(Object.keys(dto.limits).length).toBeGreaterThan(0);
  });

  it('says_capability_disabled_before_anything_else', () => {
    readyImage();
    setCapabilityEnabled('ai_image', false, 'test');
    setCapabilityGrant('ai_image', 'standard', false, 'test');

    const dto = byId(describeCapabilitiesFor(memberCaller(), NOW), 'ai_image');

    expect(dto).toMatchObject({
      enabled: false,
      available: false,
      unavailableReason: 'capability_disabled',
    });
  });

  it('says_tier_denied_before_not_configured', () => {
    setCapabilityGrant('ai_image', 'standard', false, 'test');

    const dto = byId(describeCapabilitiesFor(memberCaller(), NOW), 'ai_image');

    expect(dto.unavailableReason).toBe('tier_denied');
  });

  it('does_not_apply_the_tier_gate_to_an_administrator_or_a_system_key', () => {
    readyImage();
    setCapabilityGrant('ai_image', 'standard', false, 'test');
    setCapabilityGrant('ai_image', 'basic', false, 'test');

    for (const caller of [adminCaller(), systemKeyCaller()]) {
      expect(byId(describeCapabilitiesFor(caller, NOW), 'ai_image').available).toBe(true);
    }
  });

  it('judges_a_restricted_caller_without_a_tier_as_the_lowest_tier_like_the_gate_does', () => {
    readyImage();
    setCapabilityGrant('ai_image', 'basic', false, 'test');
    const malformed = memberCaller({ tier: null });

    const dto = byId(describeCapabilitiesFor(malformed, NOW), 'ai_image');

    expect(dto.unavailableReason).toBe('tier_denied');
  });

  it('still_offers_a_degraded_capability_and_withdraws_a_down_one', () => {
    const provider = imageProviderAt(HOST.primary);
    const bad = addCredential(provider.id, 'a');
    const good = addCredential(provider.id, 'b');
    patchCredential(bad.id, { health: 'invalid', cooldown_until: NOW + 60_000 });
    patchCredential(good.id, { health: 'ok' });

    expect(byId(describeCapabilitiesFor(memberCaller(), NOW), 'ai_image').available).toBe(true);

    patchCredential(good.id, { health: 'invalid', cooldown_until: NOW + 60_000 });

    expect(byId(describeCapabilitiesFor(memberCaller(), NOW), 'ai_image')).toMatchObject({
      available: false,
      unavailableReason: 'capability_not_configured',
    });
  });

  it('reports_the_callers_own_usage_of_the_day', () => {
    readyImage();
    setCapabilityDefaultLimit('ai_image', 5, 'test');
    const caller = memberCaller();
    const other = memberCaller({ userId: 'user-2', key: 'user:user-2' });
    reserveQuota({ scope: quotaScopeOf(caller), capabilityId: 'ai_image', units: 2, limit: 5 });

    const own = byId(describeCapabilitiesFor(caller, Date.now()), 'ai_image').quota;
    const theirs = byId(describeCapabilitiesFor(other, Date.now()), 'ai_image').quota;

    expect(own).toMatchObject({ dailyLimit: 5, used: 2, remaining: 3 });
    expect(theirs).toMatchObject({ used: 0, remaining: 5 });
  });

  it('shows_an_administrator_an_unlimited_quota', () => {
    readyImage();
    setCapabilityDefaultLimit('ai_image', 5, 'test');

    const quota = byId(describeCapabilitiesFor(adminCaller(), Date.now()), 'ai_image').quota;

    expect(quota).toMatchObject({ dailyLimit: 0, remaining: null });
  });

  it('never_identifies_an_upstream_or_a_credential', () => {
    readyImage();
    const voice = speechProviderAt(HOST.secondary, { name: 'SECRET-VOICE-UPSTREAM' });
    addCredential(voice.id, 'other-secret');
    const search = unsplashProviderAt(HOST.tertiary, { name: 'SECRET-SEARCH-UPSTREAM' });
    addCredential(search.id, 'third-secret');

    const text = JSON.stringify(describeCapabilitiesFor(memberKeyCaller(), NOW));

    for (const secret of [
      'SECRET-UPSTREAM-NAME',
      'SECRET-VOICE-UPSTREAM',
      'SECRET-SEARCH-UPSTREAM',
      'primary.example.invalid',
      'secondary.example.invalid',
      'tertiary.example.invalid',
      'secret-tag',
      'other-secret',
      'baseUrl',
      'credential',
      'providerId',
    ]) {
      expect(text).not.toContain(secret);
    }
  });
});

describe('the admin capability matrix', () => {
  let world: GatewayWorld;

  beforeEach(() => {
    world = openWorld();
  });

  afterEach(() => {
    closeWorld(world);
  });

  it('lists_six_rows_with_readiness_grants_and_todays_traffic', () => {
    const provider = imageProviderAt(HOST.primary);
    addCredential(provider.id, 'a');
    setCapabilityDefaultLimit('ai_image', 7, 'test');
    setCapabilityGrant('ai_image', 'basic', false, 'test');
    const caller = memberCaller();
    logMediaRequest({ path: '/p', capability: 'ai_image', caller, status: 200, latencyMs: 1 });
    logMediaRequest({
      path: '/p',
      capability: 'ai_image',
      caller,
      status: 502,
      latencyMs: 1,
      error: 'x',
    });
    logMediaRequest({ path: '/p', capability: 'tts', caller, status: 200, latencyMs: 1 });

    const rows = describeCapabilitiesForAdmin(Date.now());
    const image = rows.find((row) => row.id === 'ai_image');

    expect(rows.map((row) => row.id)).toEqual([...CAPABILITY_IDS]);
    expect(image).toMatchObject({
      enabled: true,
      defaultDailyLimit: 7,
      quotaUnit: 'image',
      grants: { basic: false, standard: true, premium: true },
      today: { calls: 2, errors: 1 },
      readiness: { state: 'ready' },
      tested: false,
    });
    expect(rows.find((row) => row.id === 'tts')?.today).toEqual({ calls: 1, errors: 0 });
    expect(rows.find((row) => row.id === 'image_search')?.today).toEqual({ calls: 0, errors: 0 });
  });

  it('marks_a_capability_tested_once_an_enabled_upstream_passed_a_probe_or_a_live_test', () => {
    const probed = imageProviderAt(HOST.primary);
    addCredential(probed.id, 'a');
    const live = unsplashProviderAt(HOST.secondary);
    addCredential(live.id, 'b');
    const idle = speechProviderAt(HOST.tertiary);
    addCredential(idle.id, 'c');
    // `last_*` columns are written by the probe and the live test; set them as they would.
    execute(`UPDATE capability_providers SET last_test_outcome = 'ok' WHERE id = ?`, [probed.id]);
    execute('UPDATE capability_providers SET last_live_ok = 1, last_live_at = 1 WHERE id = ?', [
      live.id,
    ]);

    const rows = describeCapabilitiesForAdmin(Date.now());

    expect(rows.find((row) => row.id === 'ai_image')?.tested).toBe(true);
    expect(rows.find((row) => row.id === 'image_search')?.tested).toBe(true);
    expect(rows.find((row) => row.id === 'tts')?.tested).toBe(false);
  });
});
