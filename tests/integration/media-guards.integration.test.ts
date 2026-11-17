import { describe, expect, it } from 'vitest';
import * as capabilityRoute from '@/app/api/admin/capabilities/[id]/route';
import * as grantsRoute from '@/app/api/admin/capabilities/[id]/grants/route';
import * as providersRoute from '@/app/api/admin/capability-providers/route';
import * as assetRoute from '@/app/api/v1/media/assets/[id]/route';
import * as imagesRoute from '@/app/api/v1/media/images/generations/route';
import * as videosRoute from '@/app/api/v1/media/videos/generations/route';
import { execute, queryOne } from '@/lib/db';
import type { AssetDto, JobDto } from '@/lib/media/view-types';
import {
  addKey,
  createMember,
  createUpstream,
  observeNetwork,
  patchUpstream,
  provisionUpstream,
  readLogRows,
  send,
  useMediaWorld,
  type Actor,
  type Reply,
} from './media-harness';
import { FIXTURES, STUB_KEYS } from './media-stub-upstream.mjs';

/**
 * The SSRF and reference rules of spec 5.8.1 (AC-23, AC-29) through real sockets, plus the
 * ".invalid canary" proof of AC-5: a refusal happens before the upstream is touched, shown
 * by an upstream whose address can never resolve.
 *
 * "Zero connections" is asserted on the stub (it would record the request) and, where the
 * target cannot listen at all, on `observeNetwork` (no `fetch` and no DNS lookup was made).
 */

const world = useMediaWorld();

const IMAGE_PATH = '/api/v1/media/images/generations';
const SWITCH = 'MEDIA_ALLOW_PRIVATE_UPSTREAM';

function generate(as: Actor, body: Record<string, unknown> = { prompt: 'a cat' }): Promise<Reply> {
  return send(imagesRoute.POST, 'POST', IMAGE_PATH, { as, body });
}

/** Run with the operator's private-upstream switch changed, then put it back. */
async function withSwitch<T>(value: 'on' | 'off', run: () => Promise<T>): Promise<T> {
  const previous = process.env[SWITCH];
  process.env[SWITCH] = value;
  try {
    return await run();
  } finally {
    if (previous === undefined) delete process.env[SWITCH];
    else process.env[SWITCH] = previous;
  }
}

describe('artifact URLs an upstream returns (spec 5.8.1, 10.3 step 9)', () => {
  it('refuses_a_private_artifact_url_and_never_opens_a_connection_to_it', async () => {
    await provisionUpstream(world, 'image');
    const member = await createMember('mona');

    // The upstream was added while the operator switch was on (a local stub); the switch is
    // off at call time, as on a real deployment: the stub answers with a loopback URL.
    const reply = await withSwitch('off', () => generate(member.apiKey));

    expect([reply.status, reply.errorCode()]).toEqual([502, 'upstream_unavailable']);
    expect(world.stub.requestsTo('ark-images')).toHaveLength(1);
    expect(world.stub.requestsTo('cdn')).toHaveLength(0);
    expect(readLogRows('ai_image')[0]).toMatchObject({ status: 502 });
  });

  it('does_not_follow_a_redirect_to_another_host_and_never_resolves_it', async () => {
    await provisionUpstream(world, 'image');
    const member = await createMember('rory');
    const network = observeNetwork();
    world.stub.fault('cdn', {
      status: 302,
      headers: { location: 'http://elsewhere.invalid/stolen.png' },
      times: 1,
    });

    const reply = await generate(member.apiKey);

    expect([reply.status, reply.errorCode()]).toEqual([502, 'upstream_unavailable']);
    expect(world.stub.requestsTo('cdn')).toHaveLength(1);
    expect(network.lookedUpHosts.some((host) => host.includes('elsewhere'))).toBe(false);
    expect(network.fetchedUrls.some((url) => url.includes('elsewhere'))).toBe(false);
  });
});

describe('the base URL an administrator types (spec 5.8.1)', () => {
  const FORBIDDEN_BASE_URLS = [
    'http://127.0.0.1:8080',
    'https://127.0.0.1',
    'https://localhost',
    'https://169.254.169.254',
    'https://[::ffff:127.0.0.1]',
    'https://0x7f.1',
    'https://user:pass@example.com',
  ];

  it('rejects_loopback_link_local_and_odd_spellings_unless_the_operator_switch_is_on', async () => {
    const network = observeNetwork();

    for (const baseUrl of FORBIDDEN_BASE_URLS) {
      const reply = await withSwitch('off', () =>
        send(providersRoute.POST, 'POST', '/api/admin/capability-providers', {
          as: world.admin,
          body: { capabilityId: 'ai_image', preset: 'ark-seedream', name: baseUrl, baseUrl },
        }),
      );
      expect([reply.status, reply.errorCode(), baseUrl]).toEqual([400, 'invalid_request', baseUrl]);
    }

    // Judged on the text alone: nothing was resolved or connected.
    expect(network.fetchedUrls).toEqual([]);
    expect(network.lookedUpHosts).toEqual([]);
  });
});

describe('a refusal never reaches the upstream (AC-5, the .invalid canary)', () => {
  it('turns_away_disabled_tier_denied_and_unconfigured_callers_without_a_lookup', async () => {
    const canaryUpstream = await createUpstream(world, 'image', {
      baseUrl: 'http://canary.invalid',
    });
    await addKey(world, canaryUpstream.id, STUB_KEYS.ark);
    const member = await createMember('cora', 'standard');
    const network = observeNetwork();
    const verdicts: Array<[string, number, string]> = [];

    // Tier denied.
    await send(grantsRoute.PUT, 'PUT', '/g', {
      as: world.admin,
      params: { id: 'ai_image' },
      body: { standard: false },
    });
    const denied = await generate(member.apiKey);
    verdicts.push(['tier', denied.status, denied.errorCode() ?? '']);
    await send(grantsRoute.PUT, 'PUT', '/g', {
      as: world.admin,
      params: { id: 'ai_image' },
      body: { standard: true },
    });
    // Capability switched off.
    await send(capabilityRoute.PATCH, 'PATCH', '/c', {
      as: world.admin,
      params: { id: 'ai_image' },
      body: { enabled: false },
    });
    const off = await generate(member.apiKey);
    verdicts.push(['switch', off.status, off.errorCode() ?? '']);
    await send(capabilityRoute.PATCH, 'PATCH', '/c', {
      as: world.admin,
      params: { id: 'ai_image' },
      body: { enabled: true },
    });
    // Capability on, but its only upstream is switched off.
    await patchUpstream(world, canaryUpstream.id, { enabled: false });
    const unconfigured = await generate(member.apiKey);
    verdicts.push(['upstream', unconfigured.status, unconfigured.errorCode() ?? '']);

    expect(verdicts).toEqual([
      ['tier', 403, 'tier_denied'],
      ['switch', 403, 'capability_disabled'],
      ['upstream', 503, 'capability_not_configured'],
    ]);
    expect(network.fetchedUrls).toEqual([]);
    expect(network.lookedUpHosts).toEqual([]);
    // Nothing was consumed: a refused call is free.
    expect(readLogRows('ai_image').filter((row) => row.status === 200)).toHaveLength(0);
  });
});

/* ------------------------------------------------------------------ callers (AC-22) */

describe('who may call (spec 5.2, AC-22, RV-25)', () => {
  it('accepts_a_key_or_a_cookie_prefers_the_key_and_refuses_cross_site_cookie_writes', async () => {
    await provisionUpstream(world, 'image');
    const ana = await createMember('ana-caller');
    const ben = await createMember('ben-caller');
    const cookieOnly = (headers: Record<string, string> = {}) =>
      send(imagesRoute.POST, 'POST', IMAGE_PATH, {
        as: ana.session,
        body: { prompt: 'a cat' },
        headers,
      });

    expect((await cookieOnly()).status).toBe(200);
    expect((await generate(ana.apiKey)).status).toBe(200);
    // Both presented: the key decides who is calling, so the picture is Ben's.
    const both = await send(imagesRoute.POST, 'POST', IMAGE_PATH, {
      as: { headers: { ...ana.session.headers, ...ben.apiKey.headers } },
      body: { prompt: 'a cat' },
    });
    expect(both.status, both.text).toBe(200);
    const assetId = both.data<{ assets: AssetDto[] }>().assets[0]?.id ?? '';
    const asBen = await send(assetRoute.GET, 'GET', `/api/v1/media/assets/${assetId}`, {
      as: ben.session,
      params: { id: assetId },
    });
    expect(asBen.status).toBe(200);
    // An invalid key is a 401 even with a valid cookie riding along.
    const badKey = await send(imagesRoute.POST, 'POST', IMAGE_PATH, {
      as: { headers: { ...ana.session.headers, 'x-api-key': `ar-${'0'.repeat(32)}` } },
      body: { prompt: 'a cat' },
    });
    // No credentials at all: the same envelope.
    const nobody = await send(imagesRoute.POST, 'POST', IMAGE_PATH, { body: { prompt: 'a cat' } });
    for (const refused of [badKey, nobody]) {
      expect(refused.status).toBe(401);
      expect(refused.json<{ error: { code: string } }>().error.code).toBe('authentication_error');
    }
    expect(badKey.text).toBe(nobody.text);

    // Only this origin's own pages (and the address bar) can ride the cookie into a paid call.
    // A sibling sub-domain is `same-site` and carries the Lax cookie: refused as well (RW-1).
    for (const site of ['cross-site', 'same-site']) {
      const refusedSite = await cookieOnly({ 'sec-fetch-site': site });
      expect([refusedSite.status, refusedSite.errorCode()], site).toEqual([
        401,
        'authentication_error',
      ]);
    }
    for (const site of ['same-origin', 'none']) {
      expect((await cookieOnly({ 'sec-fetch-site': site })).status, site).toBe(200);
    }
    const keyedCrossSite = await send(imagesRoute.POST, 'POST', IMAGE_PATH, {
      as: ana.apiKey,
      body: { prompt: 'a cat' },
      headers: { 'sec-fetch-site': 'cross-site' },
    });
    expect(keyedCrossSite.status).toBe(200);
    const readCrossSite = await send(assetRoute.GET, 'GET', `/api/v1/media/assets/${assetId}`, {
      as: ben.session,
      params: { id: assetId },
      headers: { 'sec-fetch-site': 'cross-site' },
    });
    expect(readCrossSite.status).toBe(200);
    // Cookie, key and both (3), the two allowed site values (2) and the keyed cross-site call
    // (1) reached the upstream; the refusals never did.
    expect(world.stub.requestsTo('ark-images')).toHaveLength(6);
  });
});

/* ------------------------------------------------------------------ reference assets (AC-29) */

const ASSET_URL = /^\/api\/v1\/media\/assets\/[0-9a-f-]{36}$/;

async function makeImage(as: Actor): Promise<AssetDto> {
  const reply = await generate(as, { prompt: 'a first picture' });
  expect(reply.status, reply.text).toBe(200);
  return reply.data<{ assets: AssetDto[] }>().assets[0] as AssetDto;
}

describe('a picture the caller already made, used as a reference (spec 5.8.2, AC-29)', () => {
  it('inlines_an_own_asset_for_the_upstream_without_any_download_or_lookup', async () => {
    await provisionUpstream(world, 'image');
    const member = await createMember('ines');
    const asset = await makeImage(member.apiKey);
    expect(asset.url).toMatch(ASSET_URL);
    const network = observeNetwork();
    const cdnBefore = world.stub.requestsTo('cdn').length;

    const reply = await generate(member.apiKey, {
      prompt: 'same, but blue',
      referenceImage: asset.url,
    });

    expect(reply.status, reply.text).toBe(200);
    const sent = world.stub.requestsTo('ark-images').at(-1)?.body ?? {};
    const expected = `data:image/png;base64,${FIXTURES.png.toString('base64')}`;
    expect(sent.image).toBe(expected);
    expect(sent).not.toHaveProperty('image_urls');
    // The reference came off this host's disk: no lookup for it, and the only new download is
    // the new picture's own.
    expect(network.lookedUpHosts.filter((host) => host !== '127.0.0.1')).toEqual([]);
    expect(world.stub.requestsTo('cdn').length - cdnBefore).toBe(1);
  });

  it('refuses_somebody_elses_asset_and_a_path_that_is_not_an_asset_with_a_plain_400', async () => {
    await provisionUpstream(world, 'image');
    const owner = await createMember('olga');
    const intruder = await createMember('igor');
    const asset = await makeImage(owner.apiKey);
    const before = world.stub.requestsTo('ark-images').length;

    for (const referenceImage of [asset.url, '/api/v1/media/assets/not-a-real-id', '/etc/passwd']) {
      const reply = await generate(intruder.apiKey, { prompt: 'steal it', referenceImage });
      expect([reply.status, reply.errorCode(), referenceImage]).toEqual([
        400,
        'invalid_request',
        referenceImage,
      ]);
    }
    // The answers are alike: the id of somebody else's asset is not an oracle.
    const foreign = await generate(intruder.apiKey, { prompt: 'x', referenceImage: asset.url });
    const missing = await generate(intruder.apiKey, {
      prompt: 'x',
      referenceImage: '/api/v1/media/assets/00000000-0000-4000-8000-000000000000',
    });
    expect(foreign.json()).toEqual(missing.json());
    expect(world.stub.requestsTo('ark-images')).toHaveLength(before);
  });

  it('records_a_video_first_frame_as_an_asset_reference_and_never_stores_the_pixels', async () => {
    await provisionUpstream(world, 'image');
    await provisionUpstream(world, 'video');
    const member = await createMember('vince');
    const asset = await makeImage(member.apiKey);
    // The stub's picture is one pixel; a real one is large enough to be a frame (RW-9).
    execute('UPDATE media_assets SET width = 640, height = 480 WHERE id = ?', [asset.id]);

    const reply = await send(videosRoute.POST, 'POST', '/api/v1/media/videos/generations', {
      as: member.apiKey,
      body: {
        prompt: 'the picture comes alive',
        duration: 5,
        mode: 'keyframe',
        firstFrameUrl: asset.url,
      },
    });

    expect(reply.status, reply.text).toBe(202);
    const { job } = reply.data<{ job: JobDto }>();
    const stored = queryOne<{ params_json: string }>(
      'SELECT params_json FROM media_jobs WHERE id = ?',
      [job.id],
    );
    const params = JSON.parse(stored?.params_json ?? '{}') as Record<string, unknown>;
    expect(params.firstFrame).toEqual({ type: 'asset', id: asset.id });
    expect(stored?.params_json).not.toContain('base64');
    const created = world.stub.requestsTo('ark-video-create')[0]?.body;
    expect(JSON.stringify(created)).toContain(
      `data:image/png;base64,${FIXTURES.png.toString('base64')}`,
    );
  });

  it('refuses_a_first_frame_the_video_upstream_would_refuse_before_calling_it', async () => {
    await provisionUpstream(world, 'image');
    await provisionUpstream(world, 'video');
    const member = await createMember('wanda');
    const asset = await makeImage(member.apiKey);

    const reply = await send(videosRoute.POST, 'POST', '/api/v1/media/videos/generations', {
      as: member.apiKey,
      body: {
        prompt: 'the picture comes alive',
        duration: 5,
        mode: 'keyframe',
        firstFrameUrl: asset.url,
      },
    });

    expect([reply.status, reply.errorCode()]).toEqual([400, 'invalid_request']);
    expect(reply.text).toContain('firstFrameUrl');
    expect(reply.text).toContain('300 to 6000 px');
    // Nothing was created upstream, so nothing can have been billed (RW-9).
    expect(world.stub.requestsTo('ark-video-create')).toHaveLength(0);
  });
});
