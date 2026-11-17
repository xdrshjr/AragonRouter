import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { POST as postIngest } from '@/app/api/v1/media/ingest/route';
import { queryOne } from '@/lib/db';
import { getAsset } from '@/lib/media/assets/repository';
import { setCapabilityEnabled, setCapabilityGrant } from '@/lib/media/catalog';
import { reserveQuota, setQuotaOverride } from '@/lib/media/quota';
import type { Attribution } from '@/lib/media/types';
import { listFiles, listPartFiles } from '../assets/fixtures';
import {
  CANARY_URL,
  STUB_HOSTS,
  apiRequest,
  beginMediaApiTest,
  makeAdministrator,
  makeMember,
  provisionCapability,
  quotaUsed,
  readData,
  readError,
  readLogRows,
  resolveCaller,
  stubUrl,
  type Account,
  type MediaApiWorld,
  type ProvisionedUpstream,
} from './fixtures';

const INGEST = '/api/v1/media/ingest';
const PHOTO = `https://${STUB_HOSTS.unsplashCdn}/photo-1`;
const UNSPLASH_ORIGIN = stubUrl(STUB_HOSTS.unsplash);
const UNSPLASH_DOWNLOAD = `${UNSPLASH_ORIGIN}/photos/photo-1/download`;

function ingest(headers: Record<string, string>, body: unknown): Promise<Response> {
  return postIngest(apiRequest('POST', INGEST, { headers, body }));
}

interface IngestedAsset {
  asset: { id: string; kind: string; origin: string; attribution: Attribution | null };
}

function countAssetRows(): number {
  return Number(queryOne<{ total: number }>('SELECT COUNT(*) AS total FROM media_assets')?.total);
}

function expectNoTrafficAtAll(world: MediaApiWorld): void {
  expect(world.stub.calls).toEqual([]);
  expect(world.dnsLookups).toEqual([]);
  expect(countAssetRows()).toBe(0);
}

describe('saving a search result (AC-30 route level)', () => {
  let world: MediaApiWorld;
  let alice: Account;
  beforeEach(() => {
    world = beginMediaApiTest();
    alice = makeMember('alice');
    provisionCapability('image_search');
  });
  afterEach(() => world.dispose());

  it('stores_the_file_as_an_ingest_asset_of_the_caller_and_counts_one_search_unit', async () => {
    const response = await ingest(alice.cookie, { sourceUrl: PHOTO });

    expect(response.status).toBe(201);
    const { asset } = await readData<IngestedAsset>(response);
    expect(asset).toMatchObject({ kind: 'image', origin: 'ingest' });
    expect(getAsset(asset.id)).toMatchObject({ user_id: alice.user.id, origin: 'ingest' });
    expect(quotaUsed(resolveCaller(alice.cookie), 'image_search')).toBe(1);
    expect(readLogRows().at(-1)).toMatchObject({ status: 201, capability: 'image_search' });
  });

  it('downloads_the_file_without_any_upstream_credential', async () => {
    await ingest(alice.cookie, { sourceUrl: PHOTO });

    expect(world.stub.callsTo(STUB_HOSTS.unsplashCdn)).toHaveLength(1);
    expect(world.stub.authenticatedCalls()).toEqual([]);
  });

  it.each([
    ['a javascript: url', { url: 'javascript:alert(document.cookie)' }],
    ['a data: url', { url: 'data:text/html;base64,PHNjcmlwdD48L3NjcmlwdD4=' }],
    ['an ftp url', { url: 'ftp://example.com/credit' }],
    ['a url longer than 512 characters', { url: `https://example.com/${'a'.repeat(520)}` }],
    ['a text that is not a string', { text: { html: '<script>' } }],
    ['an attribution that is not an object', 'Photo by Ada'],
  ])('rejects_an_attribution_with_%s', async (_label, attribution) => {
    const response = await ingest(alice.cookie, { sourceUrl: PHOTO, attribution });

    expect(response.status).toBe(400);
    const error = await readError(response);
    expect(error.code).toBe('invalid_request');
    expect(error.field).toBe('attribution');
    expectNoTrafficAtAll(world);
  });

  it('keeps_only_text_and_url_of_an_attribution_and_derives_the_source_itself', async () => {
    const response = await ingest(alice.cookie, {
      sourceUrl: PHOTO,
      attribution: {
        source: 'attacker',
        text: 'Photo by Ada',
        url: 'https://unsplash.com/@ada',
        html: '<img src=x onerror=alert(1)>',
      },
    });

    const { asset } = await readData<IngestedAsset>(response);
    expect(asset.attribution).toEqual({
      source: 'unsplash',
      text: 'Photo by Ada',
      url: 'https://unsplash.com/@ada',
    });
    const stored = getAsset(asset.id)?.attribution_json ?? '{}';
    expect(Object.keys(JSON.parse(stored)).sort()).toEqual(['source', 'text', 'url']);
  });

  it('cuts_an_over_long_text_and_strips_control_characters', async () => {
    const response = await ingest(alice.cookie, {
      sourceUrl: PHOTO,
      attribution: { text: `Photo\u0000 by\u001b Ada ${'x'.repeat(500)}` },
    });

    const { asset } = await readData<IngestedAsset>(response);
    const text = asset.attribution?.text ?? '';
    expect(text.length).toBeLessThanOrEqual(200);
    expect(text.startsWith('Photo by Ada')).toBe(true);
  });

  it.each([
    ['a host that is not a catalogue CDN', 'https://example.com/a.png'],
    ['a look-alike prefix host', 'https://evilimages.unsplash.com/a.png'],
    ['a look-alike suffix host', 'https://images.unsplash.com.attacker.net/a.png'],
    ['loopback (whatever the operator switch says)', 'http://127.0.0.1/a.png'],
    ['the cloud metadata address', 'http://169.254.169.254/latest/meta-data'],
    ['localhost', 'http://localhost/a.png'],
    ['a hex-spelled loopback', 'http://0x7f.1/a.png'],
  ])('refuses_a_source_url_on_%s_without_contacting_anything', async (_label, sourceUrl) => {
    const response = await ingest(alice.cookie, { sourceUrl });

    expect(response.status).toBe(400);
    const error = await readError(response);
    expect(error.code).toBe('invalid_request');
    expect(error.field).toBe('sourceUrl');
    expectNoTrafficAtAll(world);
    expect(quotaUsed(resolveCaller(alice.cookie), 'image_search')).toBe(0);
  });

  it('refuses_a_missing_source_url', async () => {
    const response = await ingest(alice.cookie, { attribution: { text: 'x' } });

    expect(response.status).toBe(400);
    expect((await readError(response)).field).toBe('sourceUrl');
  });

  it.each([
    ['a vector document', '/logo.svg'],
    ['an html page', '/error.html'],
  ])('refuses_a_file_whose_content_is_%s', async (_label, file) => {
    const response = await ingest(alice.cookie, {
      sourceUrl: `https://${STUB_HOSTS.unsplashCdn}${file}`,
    });

    expect(response.status).toBe(415);
    expect((await readError(response)).code).toBe('unsupported_media');
    expect(countAssetRows()).toBe(0);
    expect(listFiles(world.assetsRoot)).toEqual([]);
  });

  it('gives_the_quota_unit_back_when_the_download_fails', async () => {
    await ingest(alice.cookie, { sourceUrl: `https://${STUB_HOSTS.unsplashCdn}/logo.svg` });

    expect(quotaUsed(resolveCaller(alice.cookie), 'image_search')).toBe(0);
  });
});

describe('what ingest shares with the other capabilities (AC-5 for ingest)', () => {
  let world: MediaApiWorld;
  let alice: Account;
  beforeEach(() => {
    world = beginMediaApiTest();
    alice = makeMember('alice');
    provisionCapability('image_search', { baseUrl: CANARY_URL });
  });
  afterEach(() => world.dispose());

  it('refuses_a_switched_off_search_capability_before_downloading', async () => {
    setCapabilityEnabled('image_search', false, 'user:test');

    const response = await ingest(alice.cookie, { sourceUrl: PHOTO });

    expect(response.status).toBe(403);
    expect((await readError(response)).code).toBe('capability_disabled');
    expectNoTrafficAtAll(world);
  });

  it('refuses_a_tier_without_the_capability_and_audits_it', async () => {
    setCapabilityGrant('image_search', 'basic', false, 'user:test');

    const response = await ingest(alice.cookie, { sourceUrl: PHOTO });

    expect(response.status).toBe(403);
    expect((await readError(response)).code).toBe('tier_denied');
    expectNoTrafficAtAll(world);
    expect(readLogRows()).toHaveLength(1);
  });

  it('refuses_an_exhausted_daily_quota_before_downloading', async () => {
    const scope = { scopeType: 'user', scopeId: alice.user.id } as const;
    setQuotaOverride({ scope, capabilityId: 'image_search', dailyLimit: 1, actor: 'user:test' });
    expect(
      reserveQuota({ scope, capabilityId: 'image_search', units: 1, limit: 1 }),
    ).not.toBeNull();

    const response = await ingest(alice.cookie, { sourceUrl: PHOTO });

    expect(response.status).toBe(429);
    expect((await readError(response)).code).toBe('quota_exceeded');
    expectNoTrafficAtAll(world);
  });
});

describe('the download location carries the upstream key (AC-23, RV-1, P0)', () => {
  let world: MediaApiWorld;
  let alice: Account;
  let unsplash: ProvisionedUpstream;
  beforeEach(() => {
    world = beginMediaApiTest();
    alice = makeMember('alice');
    unsplash = provisionCapability('image_search');
  });
  afterEach(() => world.dispose());

  it('never_sends_the_upstream_key_to_a_download_location_on_another_host', async () => {
    const response = await ingest(alice.cookie, {
      sourceUrl: PHOTO,
      downloadLocation: `${CANARY_URL}/photos/photo-1/download`,
    });

    expect(response.status).toBe(400);
    const error = await readError(response);
    expect(error.code).toBe('invalid_request');
    expect(error.field).toBe('downloadLocation');
    // The canary host saw nothing: no request, hence no Authorization header either.
    expect(world.stub.callsTo(STUB_HOSTS.canary)).toHaveLength(0);
    expect(world.stub.authenticatedCalls()).toEqual([]);
    expect(JSON.stringify(world.stub.calls)).not.toContain(unsplash.secret);
    // The request was refused as a whole: nothing was downloaded, stored or looked up.
    expectNoTrafficAtAll(world);
    expect(quotaUsed(resolveCaller(alice.cookie), 'image_search')).toBe(0);
  });

  it.each([
    ['another port of the same host', `${UNSPLASH_ORIGIN}:8080/photos/photo-1/download`],
    ['https where the upstream is http', `https://${STUB_HOSTS.unsplash}/photos/photo-1/download`],
    ['a path that is not a download endpoint', `${UNSPLASH_ORIGIN}/me`],
    ['a path with an extra segment', `${UNSPLASH_ORIGIN}/photos/a/b/download`],
    ['credentials in the URL', `http://u:p@${STUB_HOSTS.unsplash}/photos/photo-1/download`],
    ['a host hidden behind userinfo', `${UNSPLASH_ORIGIN}@${STUB_HOSTS.canary}/photos/a/download`],
    ['a query string that is too long', `${UNSPLASH_DOWNLOAD}?${'q'.repeat(600)}`],
    ['a value with whitespace', `${UNSPLASH_DOWNLOAD} `],
    ['a relative path', '/photos/photo-1/download'],
  ])('refuses_a_download_location_with_%s', async (_label, downloadLocation) => {
    const response = await ingest(alice.cookie, { sourceUrl: PHOTO, downloadLocation });

    expect(response.status).toBe(400);
    expect((await readError(response)).field).toBe('downloadLocation');
    expectNoTrafficAtAll(world);
  });

  it('refuses_a_download_location_that_is_not_a_string', async () => {
    const response = await ingest(alice.cookie, {
      sourceUrl: PHOTO,
      downloadLocation: { href: UNSPLASH_DOWNLOAD },
    });

    expect(response.status).toBe(400);
    expectNoTrafficAtAll(world);
  });

  it('pings_the_upstreams_own_endpoint_with_its_key_and_the_cdn_without_any_key', async () => {
    const response = await ingest(alice.cookie, {
      sourceUrl: PHOTO,
      downloadLocation: UNSPLASH_DOWNLOAD,
    });

    expect(response.status).toBe(201);
    const pings = world.stub.callsTo(STUB_HOSTS.unsplash);
    expect(pings).toHaveLength(1);
    expect(pings[0]?.headers.authorization).toBe(`Client-ID ${unsplash.secret}`);
    const downloads = world.stub.callsTo(STUB_HOSTS.unsplashCdn);
    expect(downloads).toHaveLength(1);
    expect(downloads[0]?.headers.authorization).toBeUndefined();
  });

  it('does_not_follow_a_redirect_of_the_ping_so_the_key_cannot_be_led_elsewhere', async () => {
    world.stub.downloadPingRedirectTo = `${CANARY_URL}/leak`;

    const response = await ingest(alice.cookie, {
      sourceUrl: PHOTO,
      downloadLocation: UNSPLASH_DOWNLOAD,
    });

    expect(response.status).toBe(201);
    expect(world.stub.callsTo(STUB_HOSTS.unsplash)).toHaveLength(1);
    expect(world.stub.callsTo(STUB_HOSTS.canary)).toHaveLength(0);
  });

  it('ignores_the_field_for_a_preset_without_a_ping_and_sends_nothing_there', async () => {
    provisionCapability('video_search');

    const response = await ingest(alice.cookie, {
      sourceUrl: `https://${STUB_HOSTS.pexelsCdn}/photo.png`,
      downloadLocation: `${CANARY_URL}/photos/photo-1/download`,
    });

    // Pexels has no `downloadLocationPath`: there is nothing to ping, so the field is dropped.
    expect(response.status).toBe(201);
    expect(world.stub.callsTo(STUB_HOSTS.canary)).toHaveLength(0);
    expect(world.stub.authenticatedCalls()).toEqual([]);
  });
});

describe('the canary observation itself (RV-1 control)', () => {
  let world: MediaApiWorld;
  beforeEach(() => {
    world = beginMediaApiTest();
  });
  afterEach(() => world.dispose());

  it('would_see_the_key_arrive_if_the_upstream_itself_lived_on_the_canary_host', async () => {
    const upstream = provisionCapability('image_search', { baseUrl: CANARY_URL });

    const response = await ingest(makeMember('alice').cookie, {
      sourceUrl: PHOTO,
      downloadLocation: `${CANARY_URL}/photos/photo-1/download`,
    });

    // The one place a key may go is the upstream's own origin; if the harness could not see
    // a request there, the zero-request assertions of the P0 test would prove nothing.
    expect(response.status).toBe(201);
    const received = world.stub.callsTo(STUB_HOSTS.canary);
    expect(received).toHaveLength(1);
    expect(received[0]?.headers.authorization).toBe(`Client-ID ${upstream.secret}`);
  });
});

describe('the per-account storage cap on ingest (AC-30, RV-11)', () => {
  let world: MediaApiWorld;
  const BIG_FILE = `https://${STUB_HOSTS.unsplashCdn}/big/1.png?bytes=1200000`;

  afterEach(() => world.dispose());

  function start(env: Record<string, string>): void {
    world = beginMediaApiTest(env);
    provisionCapability('image_search');
  }

  it('answers_413_storage_quota_exceeded_and_leaves_no_row_and_no_file', async () => {
    start({ MEDIA_USER_STORAGE_MB: '1' });
    const alice = makeMember('alice');

    const response = await ingest(alice.cookie, { sourceUrl: BIG_FILE });

    expect(response.status).toBe(413);
    const error = await readError(response);
    expect(error.code).toBe('storage_quota_exceeded');
    expect(error.message).toMatch(/MiB/);
    expect(countAssetRows()).toBe(0);
    expect(listPartFiles(world.assetsRoot)).toEqual([]);
    expect(listFiles(world.assetsRoot)).toEqual([]);
    expect(quotaUsed(resolveCaller(alice.cookie), 'image_search')).toBe(0);
  });

  it('exempts_an_administrator_from_the_cap', async () => {
    start({ MEDIA_USER_STORAGE_MB: '1' });

    const response = await ingest(makeAdministrator().cookie, { sourceUrl: BIG_FILE });

    expect(response.status).toBe(201);
  });

  it('does_not_limit_anybody_when_the_cap_is_zero', async () => {
    start({ MEDIA_USER_STORAGE_MB: '0' });

    const response = await ingest(makeMember('alice').cookie, { sourceUrl: BIG_FILE });

    expect(response.status).toBe(201);
  });
});
