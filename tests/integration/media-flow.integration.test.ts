import fs from 'node:fs';
import { describe, expect, it } from 'vitest';
import * as capabilitiesRoute from '@/app/api/admin/capabilities/route';
import * as capabilityRoute from '@/app/api/admin/capabilities/[id]/route';
import * as grantsRoute from '@/app/api/admin/capabilities/[id]/grants/route';
import * as bulkRoute from '@/app/api/admin/capability-providers/[id]/credentials/bulk/route';
import * as credentialsRoute from '@/app/api/admin/capability-providers/[id]/credentials/route';
import * as credentialRoute from
  '@/app/api/admin/capability-providers/[id]/credentials/[credentialId]/route';
import * as providerRoute from '@/app/api/admin/capability-providers/[id]/route';
import * as quotasRoute from '@/app/api/admin/capability-quotas/route';
import * as adminLogsRoute from '@/app/api/admin/logs/route';
import * as clientCapabilitiesRoute from '@/app/api/v1/capabilities/route';
import * as assetRoute from '@/app/api/v1/media/assets/[id]/route';
import * as imagesRoute from '@/app/api/v1/media/images/generations/route';
import { queryOne } from '@/lib/db';
import type {
  AssetDto,
  CapabilityAdminDto,
  CapabilityClientDto,
  CredentialDto,
  LiveTestResultDto,
  ProbeResultDto,
  ProviderDto,
} from '@/lib/media/view-types';
import {
  GUEST,
  WRONG_STUB_KEY,
  addKey,
  createMember,
  createUpstream,
  listCredentials,
  patchUpstream,
  provisionUpstream,
  readLogRows,
  send,
  testUpstream,
  useMediaWorld,
  type Actor,
  type MediaWorld,
} from './media-harness';
import { FIXTURES, STUB_KEYS } from './media-stub-upstream.mjs';

/**
 * AC-15 / spec 10.3, steps 1, 2, 6, 7 and 8, end to end through the real handlers:
 * an upstream is created disabled, given a key, probed, live-tested, enabled, and a member's
 * `ar-` key then generates an image whose bytes the browser reads with the cookie alone. Then
 * the three things an administrator does to a running capability: switch a tier off, cap an
 * account's quota, and replace a key that turned out to be wrong.
 *
 * The stub enforces the credential kind and value (so "invalid_credentials" is the upstream's
 * own verdict) and echoes the credential in its 401 bodies, so the leak scan that runs after
 * every test proves the gateway scrubbed what an indiscreet upstream said (AC-11).
 */

const IMAGE_PATH = '/api/v1/media/images/generations';
const ASSET_PATH = '/api/v1/media/assets';

const world = useMediaWorld({
  stub: { echoCredentials: true },
  // One slot per caller makes a leaked concurrency slot visible as `too_many_inflight`.
  env: { MEDIA_MAX_INFLIGHT_PER_CALLER: '1' },
});

async function generateImage(as: Actor, body: Record<string, unknown> = { prompt: 'a cat' }) {
  return send(imagesRoute.POST, 'POST', IMAGE_PATH, { as, body });
}

async function readAdminCapability(admin: Actor, id: string): Promise<CapabilityAdminDto> {
  const reply = await send(capabilitiesRoute.GET, 'GET', '/api/admin/capabilities', { as: admin });
  expect(reply.status, reply.text).toBe(200);
  const found = reply.data<CapabilityAdminDto[]>().find((entry) => entry.id === id);
  if (!found) throw new Error(`capability ${id} is missing from the admin list`);
  return found;
}

async function readClientCapability(as: Actor, id: string): Promise<CapabilityClientDto> {
  const reply = await send(clientCapabilitiesRoute.GET, 'GET', '/api/v1/capabilities', { as });
  expect(reply.status, reply.text).toBe(200);
  const found = reply.data<CapabilityClientDto[]>().find((entry) => entry.id === id);
  if (!found) throw new Error(`capability ${id} is missing from the client list`);
  return found;
}

function imageRequestsOf(world: MediaWorld): number {
  return world.stub.requestsTo('ark-images').filter((entry) => entry.body?.prompt !== '').length;
}

describe('media admin onboarding flow (spec 10.3 steps 1-2)', () => {
  it('walks_an_upstream_from_disabled_to_a_member_reading_the_image_by_cookie', async () => {
    const member = await createMember('maria');

    // 1. A new upstream starts disabled and empty; nothing is served and nothing is dialled.
    const provider = await createUpstream(world, 'image', { enabled: false });
    expect(provider).toMatchObject({ enabled: false, preset: 'ark-seedream' });
    expect(provider.pool.total).toBe(0);
    expect((await readAdminCapability(world.admin, 'ai_image')).readiness.state).toBe(
      'no_provider',
    );
    const early = await generateImage(member.apiKey);
    expect(early.status).toBe(503);
    expect(early.errorCode()).toBe('capability_not_configured');
    expect(world.stub.state.requests).toHaveLength(0);

    // 2. A key is pasted; pasting it twice is a duplicate, not an error and not a second row.
    await addKey(world, provider.id, STUB_KEYS.ark, 'primary');
    const again = await send(
      credentialsRoute.POST,
      'POST',
      `/api/admin/capability-providers/${provider.id}/credentials`,
      { as: world.admin, params: { id: provider.id }, body: { key: STUB_KEYS.ark } },
    );
    expect(again.data<{ added: number; duplicates: number }>()).toMatchObject({
      added: 0,
      duplicates: 1,
    });
    const [credential] = await listCredentials(world, provider.id);
    expect(credential).toMatchObject({ label: 'primary', health: 'unknown', state: 'available' });
    expect(credential?.keyHint).not.toContain(STUB_KEYS.ark);

    // 3. The free probe: ARK answers an empty prompt with 400, which means "key accepted".
    const probe = await testUpstream(world, provider.id, { mode: 'probe' });
    expect(probe.status, probe.text).toBe(200);
    expect(probe.data<ProbeResultDto>()).toMatchObject({ outcome: 'ok', httpStatus: 400 });
    const probed = world.stub.requestsTo('ark-images');
    expect(probed).toHaveLength(1);
    expect(probed[0]).toMatchObject({ authKind: 'bearer', credential: STUB_KEYS.ark });
    expect((await listCredentials(world, provider.id))[0]).toMatchObject({
      health: 'ok',
      lastCheckOutcome: 'ok',
    });

    // 4. A live test spends money, so it needs a confirmation; with one it makes a real image.
    const refused = await testUpstream(world, provider.id, { mode: 'live' });
    expect(refused.status).toBe(400);
    expect(refused.errorCode()).toBe('confirm_required');
    expect(imageRequestsOf(world)).toBe(0);
    const live = await testUpstream(world, provider.id, { mode: 'live', confirmBilled: true });
    expect(live.status, live.text).toBe(200);
    const liveResult = live.data<LiveTestResultDto>();
    expect(liveResult).toMatchObject({ ok: true, outcome: 'ok', credentialLabel: 'primary' });
    const previewId = liveResult.preview?.assetId ?? '';
    expect(previewId).not.toBe('');
    expect(imageRequestsOf(world)).toBe(1);
    const previewRow = queryOne<{ origin: string; expires_at: number; created_at: number }>(
      'SELECT origin, expires_at, created_at FROM media_assets WHERE id = ?',
      [previewId],
    );
    expect(previewRow?.origin).toBe('admin_test');
    expect((previewRow?.expires_at ?? 0) - (previewRow?.created_at ?? 0)).toBe(24 * 3_600_000);
    const preview = await send(assetRoute.GET, 'GET', `${ASSET_PATH}/${previewId}`, {
      as: world.admin,
      params: { id: previewId },
    });
    expect(preview.status).toBe(200);
    expect(preview.bytes.equals(FIXTURES.png)).toBe(true);
    const afterLive = await send(providerRoute.GET, 'GET', '', {
      as: world.admin,
      params: { id: provider.id },
    });
    expect(afterLive.data<ProviderDto>().lastLive).toMatchObject({ ok: true });

    // 5. Still disabled: a member is refused. Enabling it makes the capability ready.
    expect((await generateImage(member.apiKey)).errorCode()).toBe('capability_not_configured');
    const enabled = await patchUpstream(world, provider.id, { enabled: true });
    expect(enabled.status, enabled.text).toBe(200);
    const capability = await readAdminCapability(world.admin, 'ai_image');
    expect(capability.readiness).toMatchObject({ state: 'ready', reason: 'healthy' });
    expect(capability.tested).toBe(true);
    expect(await readClientCapability(member.apiKey, 'ai_image')).toMatchObject({
      available: true,
      unavailableReason: null,
    });

    // 6. The member's `ar-` key generates; the answer names no upstream.
    const generated = await generateImage(member.apiKey, { prompt: 'a cat', count: 1 });
    expect(generated.status, generated.text).toBe(200);
    const { assets, failed } = generated.data<{ assets: AssetDto[]; failed: number }>();
    expect(failed).toBe(0);
    expect(assets).toHaveLength(1);
    const asset = assets[0] as AssetDto;
    expect(asset).toMatchObject({ kind: 'image', mime: 'image/png', origin: 'generated' });
    expect(asset.url).toBe(`${ASSET_PATH}/${asset.id}`);
    expect(generated.text).not.toContain(provider.name);
    expect(generated.text).not.toContain(world.stub.baseUrl);
    const sent = world.stub.requestsTo('ark-images').at(-1);
    expect(sent?.body).toMatchObject({ prompt: 'a cat', n: 1, response_format: 'url' });
    expect(world.stub.requestsTo('cdn').every((entry) => entry.authKind === 'none')).toBe(true);

    // 7. The browser tag has only the cookie: the bytes must still come back.
    const withCookie = await send(assetRoute.GET, 'GET', asset.url, {
      as: member.session,
      params: { id: asset.id },
    });
    expect(withCookie.status).toBe(200);
    expect(withCookie.headers.get('content-type')).toBe('image/png');
    expect(withCookie.headers.get('x-content-type-options')).toBe('nosniff');
    expect(withCookie.bytes.equals(FIXTURES.png)).toBe(true);
    const stranger = await createMember('stranger');
    const hidden = await send(assetRoute.GET, 'GET', asset.url, {
      as: stranger.session,
      params: { id: asset.id },
    });
    expect([hidden.status, hidden.errorCode()]).toEqual([404, 'not_found']);
    const anonymous = await send(assetRoute.GET, 'GET', asset.url, {
      as: GUEST,
      params: { id: asset.id },
    });
    expect([anonymous.status, anonymous.errorCode()]).toEqual([401, 'authentication_error']);
  });

  it('runs_a_free_search_live_test_without_confirmation_and_previews_three_results', async () => {
    const provider = await provisionUpstream(world, 'photos');

    const live = await testUpstream(world, provider.id, { mode: 'live' });

    expect(live.status, live.text).toBe(200);
    const result = live.data<LiveTestResultDto>();
    expect(result).toMatchObject({ ok: true, outcome: 'ok' });
    expect(result.preview?.items).toHaveLength(3);
    expect(world.stub.requestsTo('unsplash')).toHaveLength(1);
    expect(world.stub.requestsWithAuth('client-id')[0]?.credential).toBe(STUB_KEYS.unsplash);
  });
});

describe('testing before switching on (RV-14, AC-27)', () => {
  it('tests_an_upstream_whose_capability_upstream_and_key_are_all_switched_off', async () => {
    const provider = await provisionUpstream(world, 'image', { enabled: false });
    const member = await createMember('tess');
    const [credential] = await listCredentials(world, provider.id);
    await send(
      capabilityRoute.PATCH,
      'PATCH',
      '/api/admin/capabilities/ai_image',
      { as: world.admin, params: { id: 'ai_image' }, body: { enabled: false } },
    );
    const disabledKey = await send(credentialRoute.PATCH, 'PATCH', '/c', {
      as: world.admin,
      params: { id: provider.id, credentialId: credential?.id ?? '' },
      body: { enabled: false },
    });
    expect(disabledKey.data<CredentialDto>().enabled).toBe(false);

    // The key is named: a live test of a whole pool picks among the serviceable keys only.
    const probe = await testUpstream(world, provider.id, { mode: 'probe' });
    const live = await testUpstream(world, provider.id, {
      mode: 'live',
      confirmBilled: true,
      credentialId: credential?.id,
    });

    expect(probe.data<ProbeResultDto>().outcome).toBe('ok');
    expect(live.data<LiveTestResultDto>()).toMatchObject({ ok: true, outcome: 'ok' });
    // The test writes one log row of its own and costs no quota; real traffic is still refused.
    const rows = readLogRows('ai_image');
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ status: 200, user_id: expect.any(String) });
    expect(rows[0]?.path).toBe(`/api/admin/capability-providers/${provider.id}/test`);
    const refused = await generateImage(member.apiKey);
    expect([refused.status, refused.errorCode()]).toEqual([403, 'capability_disabled']);
  });
});

describe('what an administrator does to a running capability (spec 10.3 steps 6-8)', () => {
  it('denies_a_switched_off_tier_with_an_audit_row_and_never_reaches_the_upstream', async () => {
    await provisionUpstream(world, 'image');
    const standard = await createMember('sam-standard', 'standard');
    const basic = await createMember('bea-basic', 'basic');

    const switched = await send(grantsRoute.PUT, 'PUT', '/api/admin/capabilities/ai_image/grants', {
      as: world.admin,
      params: { id: 'ai_image' },
      body: { standard: false },
    });
    expect(switched.data()).toMatchObject({ basic: true, standard: false });

    const denied = await generateImage(standard.apiKey);
    expect([denied.status, denied.errorCode()]).toEqual([403, 'tier_denied']);
    expect(imageRequestsOf(world)).toBe(0);
    expect(await readClientCapability(standard.apiKey, 'ai_image')).toMatchObject({
      available: false,
      unavailableReason: 'tier_denied',
    });
    const [audit] = readLogRows('ai_image');
    expect(audit).toMatchObject({
      protocol: 'media',
      status: 403,
      error: 'tier_denied',
      capability: 'ai_image',
      user_id: standard.id,
      input_tokens: null,
      output_tokens: null,
    });
    const logs = await send(adminLogsRoute.GET, 'GET', '/api/admin/logs?capability=ai_image', {
      as: world.admin,
    });
    expect(logs.json<{ data: Array<Record<string, unknown>> }>().data[0]).toMatchObject({
      protocol: 'media',
      status: 403,
      capability: 'ai_image',
      error: 'tier_denied',
    });

    expect((await generateImage(basic.apiKey)).status).toBe(200);
    await send(grantsRoute.PUT, 'PUT', '/api/admin/capabilities/ai_image/grants', {
      as: world.admin,
      params: { id: 'ai_image' },
      body: { standard: true },
    });
    expect((await generateImage(standard.apiKey)).status).toBe(200);
  });

  it('answers_a_third_call_with_quota_exceeded_after_an_override_of_two', async () => {
    await provisionUpstream(world, 'image');
    const member = await createMember('quentin');
    const override = await send(quotasRoute.PUT, 'PUT', '/api/admin/capability-quotas', {
      as: world.admin,
      body: { scopeType: 'user', scopeId: member.id, capabilityId: 'ai_image', dailyLimit: 2 },
    });
    expect(override.data()).toMatchObject({ dailyLimit: 2, scopeLabel: 'quentin' });

    expect((await generateImage(member.apiKey)).status).toBe(200);
    expect((await generateImage(member.apiKey)).status).toBe(200);
    const refusals = [await generateImage(member.apiKey), await generateImage(member.apiKey)];

    for (const refused of refusals) {
      expect([refused.status, refused.errorCode()]).toEqual([429, 'quota_exceeded']);
      expect(Number(refused.headers.get('retry-after'))).toBeGreaterThan(0);
    }
    expect(imageRequestsOf(world)).toBe(2);
    expect((await readClientCapability(member.apiKey, 'ai_image')).quota).toMatchObject({
      dailyLimit: 2,
      used: 2,
      remaining: 0,
    });

    // Restoring inheritance keeps today's count (RV-7) and the refused calls left no slot held
    // behind: with one slot per caller the next call would otherwise be `too_many_inflight`.
    const cleared = await send(
      quotasRoute.DELETE,
      'DELETE',
      `/api/admin/capability-quotas?scopeType=user&scopeId=${member.id}&capabilityId=ai_image`,
      { as: world.admin },
    );
    expect(cleared.status).toBe(204);
    const next = await generateImage(member.apiKey);
    expect(next.status, next.text).toBe(200);
    expect((await readClientCapability(member.apiKey, 'ai_image')).quota.used).toBe(3);
  });

  it('marks_a_wrong_key_invalid_takes_the_capability_down_and_cleans_it_by_count', async () => {
    const provider = await provisionUpstream(world, 'image');
    const member = await createMember('wendy');
    const [good] = await listCredentials(world, provider.id);
    await send(credentialRoute.DELETE, 'DELETE', '', {
      as: world.admin,
      params: { id: provider.id, credentialId: good?.id ?? '' },
    });
    await addKey(world, provider.id, WRONG_STUB_KEY, 'typo');

    // The first real request finds out the hard way.
    const unlucky = await generateImage(member.apiKey);
    expect([unlucky.status, unlucky.errorCode()]).toEqual([503, 'capability_unavailable']);

    const probe = await testUpstream(world, provider.id, { mode: 'probe' });
    expect(probe.data<ProbeResultDto>().outcome).toBe('invalid_credentials');
    const [wrong] = await listCredentials(world, provider.id);
    expect(wrong).toMatchObject({ health: 'invalid', state: 'invalid', lastStatus: 401 });
    expect((await readAdminCapability(world.admin, 'ai_image')).readiness).toMatchObject({
      state: 'down',
      reason: 'all_credentials_down',
    });
    const before = imageRequestsOf(world);
    const refused = await generateImage(member.apiKey);
    expect([refused.status, refused.errorCode()]).toEqual([503, 'capability_not_configured']);
    expect(imageRequestsOf(world)).toBe(before);

    // "Clear failed keys" carries the count the administrator confirmed.
    const bulkPath = `/api/admin/capability-providers/${provider.id}/credentials/bulk`;
    const stale = await send(bulkRoute.POST, 'POST', bulkPath, {
      as: world.admin,
      params: { id: provider.id },
      body: { action: 'delete', scope: { status: 'failed' }, expectedCount: 5 },
    });
    expect([stale.status, stale.errorCode()]).toEqual([409, 'scope_changed']);
    expect(stale.json<{ error: { actual: number } }>().error.actual).toBe(1);
    expect(await listCredentials(world, provider.id)).toHaveLength(1);
    const cleaned = await send(bulkRoute.POST, 'POST', bulkPath, {
      as: world.admin,
      params: { id: provider.id },
      body: { action: 'delete', scope: { status: 'failed' }, expectedCount: 1 },
    });
    expect(cleaned.data()).toEqual({ affected: 1, skipped: 0 });
    expect(await listCredentials(world, provider.id)).toHaveLength(0);
    expect((await readAdminCapability(world.admin, 'ai_image')).readiness.state).toBe(
      'no_credential',
    );
  });
});

describe('what a member is told when the operator has a problem (spec 5.9)', () => {
  it('words_a_dead_key_neutrally_for_the_client_and_keeps_detail_in_the_log', async () => {
    const provider = await createUpstream(world, 'image');
    await addKey(world, provider.id, WRONG_STUB_KEY, 'typo');
    const member = await createMember('nora');

    const unlucky = await generateImage(member.apiKey);

    expect([unlucky.status, unlucky.errorCode()]).toEqual([503, 'capability_unavailable']);
    const message = unlucky.json<{ error: { message: string } }>().error.message;
    // Neutral: neither the upstream's status line nor a word of its answer reaches the client.
    expect(message).not.toMatch(/HTTP \d{3}/);
    expect(message).not.toContain('stub:');
    expect(message).not.toContain('received');
    const [row] = readLogRows('ai_image');
    expect(row).toMatchObject({ status: 503, error: 'invalid_credentials' });
  });
});

describe('two accounts and one picture (spec 10.3 step 10)', () => {
  it('stores_one_file_per_picture_and_keeps_it_until_the_last_owner_deletes_it', async () => {
    await provisionUpstream(world, 'image');
    const first = await createMember('first');
    const second = await createMember('second');
    const ids: string[] = [];
    for (const member of [first, second]) {
      const reply = await generateImage(member.apiKey);
      ids.push(reply.data<{ assets: AssetDto[] }>().assets[0]?.id ?? '');
    }

    const files = fs.readdirSync(world.assetsDir, { recursive: true, withFileTypes: true })
      .filter((entry) => entry.isFile() && entry.name.endsWith('.png'));
    expect(files).toHaveLength(1);
    const removed = await send(assetRoute.DELETE, 'DELETE', `${ASSET_PATH}/${ids[0]}`, {
      as: first.apiKey,
      params: { id: ids[0] ?? '' },
    });
    expect(removed.status).toBe(204);
    const gone = await send(assetRoute.GET, 'GET', `${ASSET_PATH}/${ids[0]}`, {
      as: first.apiKey,
      params: { id: ids[0] ?? '' },
    });
    expect(gone.status).toBe(404);
    const kept = await send(assetRoute.GET, 'GET', `${ASSET_PATH}/${ids[1]}`, {
      as: second.apiKey,
      params: { id: ids[1] ?? '' },
    });
    expect(kept.status).toBe(200);
    expect(kept.bytes.equals(FIXTURES.png)).toBe(true);
  });
});

