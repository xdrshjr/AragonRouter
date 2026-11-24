import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GET as readCapabilities } from '@/app/api/v1/capabilities/route';
import { DELETE as deleteAsset, GET as readAsset } from '@/app/api/v1/media/assets/[id]/route';
import { POST as postSpeech } from '@/app/api/v1/media/audio/speech/route';
import { POST as postImages } from '@/app/api/v1/media/images/generations/route';
import { POST as postIngest } from '@/app/api/v1/media/ingest/route';
import { POST as cancelJob } from '@/app/api/v1/media/jobs/[id]/cancel/route';
import { GET as readJob } from '@/app/api/v1/media/jobs/[id]/route';
import { POST as searchImages } from '@/app/api/v1/media/search/images/route';
import { POST as searchSounds } from '@/app/api/v1/media/search/sounds/route';
import { POST as searchVideos } from '@/app/api/v1/media/search/videos/route';
import { POST as postVideos } from '@/app/api/v1/media/videos/generations/route';
import { revokeApiKey } from '@/lib/apikeys';
import { execute, queryOne } from '@/lib/db';
import {
  DENIAL_SPECS,
  authorizeCapabilityAccess,
  mediaDenial,
} from '@/lib/media/access';
import { setCapabilityEnabled, setCapabilityGrant } from '@/lib/media/catalog';
import { MEDIA_ERROR_CODES, type CapabilityId, type DenialReason } from '@/lib/media/types';
import { secondsUntilQuotaReset, setQuotaOverride } from '@/lib/media/quota';
import { getMediaMaxLiveJobsPerCaller } from '@/lib/env';
import { createProvider } from '@/lib/media/providers/crud';
import { updateUser } from '@/lib/users';
import { seedJob } from '../caller-fixtures';
import { ADMIN_CONTEXT } from '../pool-fixtures';
import {
  CANARY_URL,
  apiRequest,
  beginMediaApiTest,
  idContext,
  issueKey,
  makeAdministrator,
  makeMember,
  presetOf,
  provisionCapability,
  quotaUsed,
  readError,
  readLogRows,
  resolveCaller,
  storeTestAsset,
  type MediaApiWorld,
} from './fixtures';

type HeaderMap = Record<string, string>;

const IMAGES = '/api/v1/media/images/generations';
const VIDEOS = '/api/v1/media/videos/generations';
const SPEECH = '/api/v1/media/audio/speech';
const SEARCH_IMAGES = '/api/v1/media/search/images';
const SEARCH_VIDEOS = '/api/v1/media/search/videos';
const SEARCH_SOUNDS = '/api/v1/media/search/sounds';
const NO_CREDENTIALS_BODY = {
  error: { message: 'invalid or missing credentials', code: 'authentication_error' },
};

/** Every client route, called the way a guest (or any credential) would. */
interface ClientRoute {
  name: string;
  call: (headers: HeaderMap) => Promise<Response>;
}

function post(
  handler: (request: Request) => Promise<Response>,
  route: string,
  body: unknown,
): (headers: HeaderMap) => Promise<Response> {
  return (headers) => handler(apiRequest('POST', route, { headers, body }));
}

const CLIENT_ROUTES: ClientRoute[] = [
  {
    name: 'GET /capabilities',
    call: (headers) => readCapabilities(apiRequest('GET', '/api/v1/capabilities', { headers })),
  },
  { name: 'POST images', call: post(postImages, IMAGES, { prompt: 'a cat' }) },
  { name: 'POST videos', call: post(postVideos, VIDEOS, { prompt: 'a cat' }) },
  { name: 'POST speech', call: post(postSpeech, SPEECH, { text: 'hello' }) },
  { name: 'POST search images', call: post(searchImages, SEARCH_IMAGES, { query: 'x' }) },
  { name: 'POST search videos', call: post(searchVideos, SEARCH_VIDEOS, { query: 'x' }) },
  { name: 'POST search sounds', call: post(searchSounds, SEARCH_SOUNDS, { query: 'x' }) },
  {
    name: 'POST ingest',
    call: post(postIngest, '/api/v1/media/ingest', { sourceUrl: 'https://images.unsplash.com/a' }),
  },
  {
    name: 'GET job',
    call: (headers) =>
      readJob(apiRequest('GET', '/api/v1/media/jobs/j1', { headers }), idContext('j1')),
  },
  {
    name: 'POST cancel job',
    call: (headers) =>
      cancelJob(apiRequest('POST', '/api/v1/media/jobs/j1/cancel', { headers }), idContext('j1')),
  },
  {
    name: 'GET asset',
    call: (headers) =>
      readAsset(apiRequest('GET', '/api/v1/media/assets/a1', { headers }), idContext('a1')),
  },
  {
    name: 'DELETE asset',
    call: (headers) =>
      deleteAsset(apiRequest('DELETE', '/api/v1/media/assets/a1', { headers }), idContext('a1')),
  },
];

function expectNothingContacted(world: MediaApiWorld): void {
  expect(world.stub.calls).toEqual([]);
  expect(world.dnsLookups).toEqual([]);
}

/* ------------------------------------------------------------------ AC-22 */

describe('caller authentication of the client surface (AC-22)', () => {
  let world: MediaApiWorld;
  beforeEach(() => {
    world = beginMediaApiTest();
  });
  afterEach(() => world.dispose());

  it('accepts_the_session_cookie_alone', async () => {
    const alice = makeMember('alice');
    const response = await readCapabilities(
      apiRequest('GET', '/api/v1/capabilities', { headers: alice.cookie }),
    );
    expect(response.status).toBe(200);
  });

  it('accepts_an_api_key_alone', async () => {
    const key = issueKey(makeMember('alice').user);
    const response = await readCapabilities(
      apiRequest('GET', '/api/v1/capabilities', { headers: key.headers }),
    );
    expect(response.status).toBe(200);
  });

  it('accepts_the_key_as_a_bearer_token', async () => {
    const key = issueKey(makeMember('alice').user);
    const response = await readCapabilities(
      apiRequest('GET', '/api/v1/capabilities', {
        headers: { authorization: `Bearer ${key.secret}` },
      }),
    );
    expect(response.status).toBe(200);
  });

  it('lets_the_key_win_when_a_key_and_a_cookie_are_both_presented', async () => {
    const alice = makeMember('alice');
    const bob = makeMember('bob');
    const asset = await storeTestAsset({ owner: { userId: alice.user.id, apiKeyId: null } });
    const read = (headers: HeaderMap): Promise<Response> =>
      readAsset(
        apiRequest('GET', `/api/v1/media/assets/${asset.id}`, { headers }),
        idContext(asset.id),
      );

    const aliceKeyBobCookie = await read({ ...bob.cookie, ...issueKey(alice.user).headers });
    const bobKeyAliceCookie = await read({ ...alice.cookie, ...issueKey(bob.user).headers });

    expect(aliceKeyBobCookie.status).toBe(200);
    expect(bobKeyAliceCookie.status).toBe(404);
    await aliceKeyBobCookie.body?.cancel();
  });

  it('refuses_an_unknown_key_even_when_a_valid_cookie_rides_along', async () => {
    const alice = makeMember('alice');
    const response = await readCapabilities(
      apiRequest('GET', '/api/v1/capabilities', {
        headers: { ...alice.cookie, 'x-api-key': `ar-${'0'.repeat(32)}` },
      }),
    );
    expect(response.status).toBe(401);
  });

  it('answers_a_request_without_credentials_with_the_documented_401_body', async () => {
    const response = await readCapabilities(apiRequest('GET', '/api/v1/capabilities'));
    expect(response.status).toBe(401);
    expect(await response.json()).toEqual(NO_CREDENTIALS_BODY);
  });

  it('answers_500_not_401_when_the_key_cannot_be_looked_up', async () => {
    const key = issueKey(makeMember('erin').user);
    // The lookup itself fails (the table is gone): that is not the key being wrong.
    execute('DROP TABLE api_keys');
    const spy = vi.spyOn(console, 'error').mockImplementation(() => undefined);

    const response = await readCapabilities(
      apiRequest('GET', '/api/v1/capabilities', { headers: key.headers }),
    );

    expect(response.status).toBe(500);
    expect(await readError(response)).toMatchObject({ code: 'internal_error' });
    expect(spy).toHaveBeenCalled();
  });

  it('gives_every_kind_of_authentication_failure_the_same_401', async () => {
    const owner = makeMember('alice');
    const disabledOwnerKey = issueKey(owner.user);
    const revoked = issueKey(makeMember('bob').user);
    const disabledSession = makeMember('carol');
    updateUser(owner.user.id, { status: 'disabled' });
    updateUser(disabledSession.user.id, { status: 'disabled' });
    expect(revokeApiKey(revoked.id)).toBe(true);
    const crossSite = { ...makeMember('dave').cookie, 'sec-fetch-site': 'cross-site' };
    const attempts: Array<[string, HeaderMap]> = [
      ['no credentials', {}],
      ['unknown key', { 'x-api-key': `ar-${'1'.repeat(32)}` }],
      ['key of a disabled owner', disabledOwnerKey.headers],
      ['revoked key', revoked.headers],
      ['session of a disabled account', disabledSession.cookie],
    ];

    const bodies: string[] = [];
    for (const [label, headers] of attempts) {
      const request = apiRequest('GET', '/api/v1/capabilities', { headers });
      const response = await readCapabilities(request);
      expect(response.status, label).toBe(401);
      bodies.push(await response.text());
    }
    const cross = await postImages(
      apiRequest('POST', IMAGES, { headers: crossSite, body: { prompt: 'x' } }),
    );
    expect(cross.status).toBe(401);
    bodies.push(await cross.text());

    expect(new Set(bodies).size).toBe(1);
    expect(JSON.parse(bodies[0] ?? '')).toEqual(NO_CREDENTIALS_BODY);
  });

  it('refuses_a_cookie_only_write_that_a_browser_marked_cross_site', async () => {
    const alice = makeMember('alice');
    const asset = await storeTestAsset({ owner: { userId: alice.user.id, apiKeyId: null } });
    const headers = { ...alice.cookie, 'sec-fetch-site': 'cross-site' };

    const posted = await cancelJob(
      apiRequest('POST', '/api/v1/media/jobs/j1/cancel', { headers }),
      idContext('j1'),
    );
    const deleted = await deleteAsset(
      apiRequest('DELETE', `/api/v1/media/assets/${asset.id}`, { headers }),
      idContext(asset.id),
    );

    expect(posted.status).toBe(401);
    expect(deleted.status).toBe(401);
    const stored = queryOne<{ deleted_at: number | null }>(
      'SELECT deleted_at FROM media_assets WHERE id = ?',
      [asset.id],
    );
    expect(stored?.deleted_at).toBeNull();
  });

  it.each([
    ['an absent header (curl, a server)', undefined],
    ['same-origin', 'same-origin'],
    ['none (typed into the address bar)', 'none'],
  ])('lets_a_cookie_only_write_through_with_%s', async (_label, value) => {
    const alice = makeMember('alice');
    const headers =
      value === undefined ? alice.cookie : { ...alice.cookie, 'sec-fetch-site': value };
    const response = await cancelJob(
      apiRequest('POST', '/api/v1/media/jobs/unknown/cancel', { headers }),
      idContext('unknown'),
    );
    // Authentication passed: the answer is about the job, not about the credentials.
    expect(response.status).toBe(404);
    expect((await readError(response)).code).toBe('not_found');
  });

  // RW-1 regression guard: `same-site` is what a sibling sub-domain sends, and the Lax cookie
  // rides along with it. It must not be waved through together with `same-origin`.
  it('refuses_a_cookie_only_write_from_a_same_site_sibling_page', async () => {
    const alice = makeMember('alice');
    const asset = await storeTestAsset({ owner: { userId: alice.user.id, apiKeyId: null } });
    const headers = { ...alice.cookie, 'sec-fetch-site': 'same-site' };

    const posted = await cancelJob(
      apiRequest('POST', '/api/v1/media/jobs/j1/cancel', { headers }),
      idContext('j1'),
    );
    const deleted = await deleteAsset(
      apiRequest('DELETE', `/api/v1/media/assets/${asset.id}`, { headers }),
      idContext(asset.id),
    );

    expect(posted.status).toBe(401);
    expect(await posted.json()).toEqual(NO_CREDENTIALS_BODY);
    expect(deleted.status).toBe(401);
    const stored = queryOne<{ deleted_at: number | null }>(
      'SELECT deleted_at FROM media_assets WHERE id = ?',
      [asset.id],
    );
    expect(stored?.deleted_at).toBeNull();
  });

  it('refuses_a_cookie_only_write_with_an_unknown_fetch_site_value', async () => {
    const alice = makeMember('alice');
    const response = await cancelJob(
      apiRequest('POST', '/api/v1/media/jobs/j1/cancel', {
        headers: { ...alice.cookie, 'sec-fetch-site': 'garbage' },
      }),
      idContext('j1'),
    );
    expect(response.status).toBe(401);
  });

  // RW-1 regression guard: `text/plain` is a CORS "simple request", sent without a pre-flight.
  it('refuses_a_cookie_only_write_whose_body_is_text_plain', async () => {
    const alice = makeMember('alice');
    const response = await postImages(
      new Request(`http://gateway.test${IMAGES}`, {
        method: 'POST',
        headers: { ...alice.cookie, 'content-type': 'text/plain', 'content-length': '18' },
        body: JSON.stringify({ prompt: 'a cat' }),
      }),
    );
    expect(response.status).toBe(400);
    expect((await readError(response)).code).toBe('invalid_request');
    expectNothingContacted(world);
  });

  it.each([
    ['a form post', 'application/x-www-form-urlencoded'],
    ['multipart', 'multipart/form-data; boundary=x'],
    ['a missing type', undefined],
  ])('refuses_a_cookie_only_write_with_%s_as_its_body', async (_label, contentType) => {
    const alice = makeMember('alice');
    // A browser announces its body's length; so must this request, or it has no body to judge.
    const headers: HeaderMap = { ...alice.cookie, 'content-length': '2' };
    if (contentType !== undefined) headers['content-type'] = contentType;
    const response = await cancelJob(
      new Request('http://gateway.test/api/v1/media/jobs/unknown/cancel', {
        method: 'POST',
        headers,
        // A Blob carries no type of its own, so "a missing type" really is missing.
        body: new Blob(['{}']),
      }),
      idContext('unknown'),
    );
    expect(response.status).toBe(400);
    expect((await readError(response)).code).toBe('invalid_request');
  });

  it.each([
    ['application/json', 'application/json'],
    ['a charset parameter', 'application/json; charset=utf-8'],
    ['an upper-case type', 'Application/JSON'],
  ])('accepts_a_cookie_only_write_declared_as_json_with_%s', async (_label, contentType) => {
    const alice = makeMember('alice');
    const response = await cancelJob(
      new Request('http://gateway.test/api/v1/media/jobs/unknown/cancel', {
        method: 'POST',
        headers: { ...alice.cookie, 'content-type': contentType, 'content-length': '2' },
        body: '{}',
      }),
      idContext('unknown'),
    );
    // Authentication passed: the answer is about the job, not about the credentials.
    expect(response.status).toBe(404);
  });

  it('does_not_ask_a_bodyless_cookie_write_for_a_content_type', async () => {
    const alice = makeMember('alice');
    const response = await cancelJob(
      new Request('http://gateway.test/api/v1/media/jobs/unknown/cancel', {
        method: 'POST',
        headers: { ...alice.cookie, 'content-length': '0' },
      }),
      idContext('unknown'),
    );
    expect(response.status).toBe(404);
  });

  // Found by the runtime smoke, not by in-process requests: Next hands every non-GET handler
  // a body stream, and a browser DELETE with no body announces no length. The console's own
  // "delete my asset" was answered 400 until the body was judged from the headers alone.
  it('does_not_mistake_the_empty_stream_of_a_bodyless_cookie_delete_for_a_body', async () => {
    const alice = makeMember('alice');
    const emptyStream = new ReadableStream({ start: (controller) => controller.close() });
    const response = await cancelJob(
      new Request('http://gateway.test/api/v1/media/jobs/unknown/cancel', {
        method: 'POST',
        headers: { ...alice.cookie },
        body: emptyStream,
        // Node's Request insists on this for a stream body; it is not a header.
        duplex: 'half',
      } as RequestInit),
      idContext('unknown'),
    );
    expect(response.status).toBe(404);
  });
  it('does_not_ask_a_key_call_for_a_content_type', async () => {
    const key = issueKey(makeMember('alice').user);
    const response = await cancelJob(
      new Request('http://gateway.test/api/v1/media/jobs/unknown/cancel', {
        method: 'POST',
        headers: { ...key.headers, 'content-type': 'text/plain', 'content-length': '2' },
        body: '{}',
      }),
      idContext('unknown'),
    );
    expect(response.status).toBe(404);
  });

  it('keeps_the_content_type_rule_from_telling_a_guest_anything', async () => {
    const response = await postImages(
      new Request(`http://gateway.test${IMAGES}`, {
        method: 'POST',
        headers: { 'content-type': 'text/plain', 'content-length': '1' },
        body: 'x',
      }),
    );
    expect(response.status).toBe(401);
    expect(await response.json()).toEqual(NO_CREDENTIALS_BODY);
  });

  it('does_not_apply_the_cross_site_rule_to_key_calls_or_to_reads', async () => {
    const alice = makeMember('alice');
    const key = issueKey(alice.user);
    const crossSite = { 'sec-fetch-site': 'cross-site' };

    const keyWrite = await cancelJob(
      apiRequest('POST', '/api/v1/media/jobs/unknown/cancel', {
        headers: { ...key.headers, ...crossSite },
      }),
      idContext('unknown'),
    );
    const cookieRead = await readCapabilities(
      apiRequest('GET', '/api/v1/capabilities', { headers: { ...alice.cookie, ...crossSite } }),
    );

    expect(keyWrite.status).toBe(404);
    expect(cookieRead.status).toBe(200);
  });
});

/* ------------------------------------------------------------------ AC-12 (guests) */

describe('guests on the client surface (AC-12)', () => {
  let world: MediaApiWorld;
  beforeEach(() => {
    world = beginMediaApiTest();
  });
  afterEach(() => world.dispose());

  it.each(CLIENT_ROUTES)('answers_401_for_a_guest_on_$name', async ({ call }) => {
    const response = await call({});
    expect(response.status).toBe(401);
    expect(await response.json()).toEqual(NO_CREDENTIALS_BODY);
    expectNothingContacted(world);
  });
});

/* ------------------------------------------------------------------ AC-5 */

/** Section 5.4 / 7.5, written out independently of `DENIAL_SPECS`. */
interface DocumentedRefusal {
  status: number;
  code: string;
  retry?: string;
}

const DOCUMENTED_REFUSALS: Record<DenialReason, DocumentedRefusal> = {
  capability_disabled: { status: 403, code: 'capability_disabled' },
  tier_denied: { status: 403, code: 'tier_denied' },
  not_configured: { status: 503, code: 'capability_not_configured' },
  too_many_inflight: { status: 429, code: 'too_many_inflight', retry: '2' },
  too_many_jobs: { status: 429, code: 'too_many_jobs', retry: '5' },
  quota_exceeded: { status: 429, code: 'quota_exceeded' },
};

describe('the refusal table (AC-5)', () => {
  it('documents_a_status_and_a_code_for_every_denial_reason', () => {
    expect(Object.keys(DENIAL_SPECS).sort()).toEqual(Object.keys(DOCUMENTED_REFUSALS).sort());
    for (const [reason, documented] of Object.entries(DOCUMENTED_REFUSALS)) {
      const spec = mediaDenial(reason as DenialReason);
      expect(spec.status, reason).toBe(documented.status);
      expect(spec.code, reason).toBe(documented.code);
      expect(MEDIA_ERROR_CODES, reason).toContain(spec.code);
      const retry = spec.retryAfterSeconds;
      expect(retry === undefined ? undefined : String(retry), reason).toBe(documented.retry);
    }
  });

  it('lets_the_verdict_override_the_retry_hint_of_a_spent_quota', () => {
    expect(mediaDenial('quota_exceeded', 3600).retryAfterSeconds).toBe(3600);
  });
});

interface RefusalRoute {
  capabilityId: CapabilityId;
  name: string;
  call: (headers: HeaderMap) => Promise<Response>;
}

const REFUSAL_ROUTES: RefusalRoute[] = [
  { capabilityId: 'ai_image', name: 'images', call: post(postImages, IMAGES, { prompt: 'a cat' }) },
  { capabilityId: 'ai_video', name: 'videos', call: post(postVideos, VIDEOS, { prompt: 'a cat' }) },
  { capabilityId: 'tts', name: 'speech', call: post(postSpeech, SPEECH, { text: 'hello' }) },
  {
    capabilityId: 'image_search',
    name: 'image search',
    call: post(searchImages, '/api/v1/media/search/images', { query: 'cat' }),
  },
  {
    capabilityId: 'video_search',
    name: 'video search',
    call: post(searchVideos, '/api/v1/media/search/videos', { query: 'cat' }),
  },
  {
    capabilityId: 'audio_search',
    name: 'sound search',
    call: post(searchSounds, '/api/v1/media/search/sounds', { query: 'cat' }),
  },
];

async function expectRefusal(response: Response, reason: DenialReason): Promise<void> {
  const documented = DOCUMENTED_REFUSALS[reason];
  expect(response.status).toBe(documented.status);
  expect((await readError(response)).code).toBe(documented.code);
  expect(response.headers.get('retry-after')).toBe(documented.retry ?? null);
}

describe('a refusal never reaches an upstream and never costs quota (AC-5)', () => {
  let world: MediaApiWorld;
  beforeEach(() => {
    world = beginMediaApiTest();
  });
  afterEach(() => world.dispose());

  describe.each(REFUSAL_ROUTES)('on $name', ({ capabilityId, call }) => {
    it('refuses_a_switched_off_capability_without_contacting_the_upstream', async () => {
      const alice = makeMember('alice');
      provisionCapability(capabilityId, { baseUrl: CANARY_URL });
      setCapabilityEnabled(capabilityId, false, 'user:test');

      await expectRefusal(await call(alice.cookie), 'capability_disabled');

      expectNothingContacted(world);
      expect(quotaUsed(resolveCaller(alice.cookie), capabilityId)).toBe(0);
      expect(readLogRows()).toEqual([]);
    });

    it('refuses_a_tier_without_the_capability_and_writes_one_audit_row', async () => {
      const alice = makeMember('alice', { tier: 'basic' });
      provisionCapability(capabilityId, { baseUrl: CANARY_URL });
      setCapabilityGrant(capabilityId, 'basic', false, 'user:test');

      await expectRefusal(await call(alice.cookie), 'tier_denied');

      expectNothingContacted(world);
      expect(quotaUsed(resolveCaller(alice.cookie), capabilityId)).toBe(0);
      const rows = readLogRows();
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({
        protocol: 'media',
        status: 403,
        error: 'tier_denied',
        capability: capabilityId,
        user_id: alice.user.id,
      });
    });

    it('refuses_a_capability_without_an_upstream', async () => {
      const alice = makeMember('alice');

      await expectRefusal(await call(alice.cookie), 'not_configured');

      expectNothingContacted(world);
      expect(readLogRows()).toEqual([]);
    });

    it('refuses_a_capability_whose_upstream_has_no_credential', async () => {
      const alice = makeMember('alice');
      createProvider(
        {
          capabilityId,
          preset: presetOf(capabilityId),
          name: 'No keys',
          baseUrl: CANARY_URL,
        },
        ADMIN_CONTEXT,
      );

      await expectRefusal(await call(alice.cookie), 'not_configured');

      expectNothingContacted(world);
    });
  });

  it('does_not_apply_the_tier_gate_to_an_administrator_or_a_system_key', async () => {
    provisionCapability('image_search');
    setCapabilityGrant('image_search', 'basic', false, 'user:test');
    const search = (headers: HeaderMap): Promise<Response> =>
      searchImages(apiRequest('POST', SEARCH_IMAGES, { headers, body: { query: 'x' } }));

    const asAdministrator = await search(makeAdministrator().cookie);
    const asSystemKey = await search(issueKey(null).headers);
    const asBasicMember = await search(makeMember('alice', { tier: 'basic' }).cookie);

    expect(asAdministrator.status).toBe(200);
    expect(asSystemKey.status).toBe(200);
    expect(asBasicMember.status).toBe(403);
  });

  it('refuses_an_exhausted_daily_quota_with_the_seconds_to_utc_midnight', async () => {
    const alice = makeMember('alice');
    provisionCapability('ai_image', { baseUrl: CANARY_URL });
    setQuotaOverride({
      scope: { scopeType: 'user', scopeId: alice.user.id },
      capabilityId: 'ai_image',
      dailyLimit: 2,
      actor: 'user:test',
    });

    const before = secondsUntilQuotaReset(Date.now());
    const response = await postImages(
      apiRequest('POST', IMAGES, { headers: alice.cookie, body: { prompt: 'a cat', count: 3 } }),
    );
    const after = secondsUntilQuotaReset(Date.now());

    expect(response.status).toBe(429);
    expect((await readError(response)).code).toBe('quota_exceeded');
    const retry = Number(response.headers.get('retry-after'));
    expect(retry).toBeLessThanOrEqual(before);
    expect(retry).toBeGreaterThanOrEqual(after);
    expectNothingContacted(world);
    expect(quotaUsed(resolveCaller(alice.cookie), 'ai_image')).toBe(0);
  });

  it('refuses_a_caller_who_already_has_the_maximum_requests_in_flight', async () => {
    const alice = makeMember('alice');
    provisionCapability('ai_image', { baseUrl: CANARY_URL });
    const caller = resolveCaller(alice.cookie);
    for (let held = 0; held < 2; held += 1) {
      expect(authorizeCapabilityAccess(caller, 'ai_image', { units: 1 }).ok).toBe(true);
    }
    const spentBefore = quotaUsed(caller, 'ai_image');

    const response = await postImages(
      apiRequest('POST', IMAGES, { headers: alice.cookie, body: { prompt: 'a cat' } }),
    );

    await expectRefusal(response, 'too_many_inflight');
    expectNothingContacted(world);
    expect(quotaUsed(caller, 'ai_image')).toBe(spentBefore);
  });

  it('refuses_a_caller_who_already_has_the_maximum_active_video_jobs', async () => {
    const alice = makeMember('alice');
    const { providerId } = provisionCapability('ai_video', { baseUrl: CANARY_URL });
    for (let job = 0; job < getMediaMaxLiveJobsPerCaller(); job += 1) {
      seedJob(providerId, { userId: alice.user.id, status: 'running' });
    }

    const response = await postVideos(
      apiRequest('POST', VIDEOS, { headers: alice.cookie, body: { prompt: 'a cat' } }),
    );

    await expectRefusal(response, 'too_many_jobs');
    expectNothingContacted(world);
    expect(quotaUsed(resolveCaller(alice.cookie), 'ai_video')).toBe(0);
  });
});

/* ------------------------------------------------------------------ RV-26, RV-6 */

describe('slots taken before a refusal are given back (RV-26, RV-6)', () => {
  let world: MediaApiWorld;
  beforeEach(() => {
    world = beginMediaApiTest();
  });
  afterEach(() => world.dispose());

  it('serves_the_first_request_after_three_quota_refusals', async () => {
    const alice = makeMember('alice');
    provisionCapability('ai_image');
    setQuotaOverride({
      scope: { scopeType: 'user', scopeId: alice.user.id },
      capabilityId: 'ai_image',
      dailyLimit: 1,
      actor: 'user:test',
    });
    const askFor = (count: number): Promise<Response> =>
      postImages(
        apiRequest('POST', IMAGES, { headers: alice.cookie, body: { prompt: 'cat', count } }),
      );

    for (let refusal = 0; refusal < 3; refusal += 1) {
      expect((await askFor(2)).status).toBe(429);
    }
    const served = await askFor(1);

    // Three leaked slots would exceed the limit of two and answer too_many_inflight.
    expect(served.status).toBe(200);
  });

  it('admits_exactly_the_maximum_of_concurrent_video_submissions', async () => {
    const alice = makeMember('alice');
    provisionCapability('ai_video');
    const maximum = getMediaMaxLiveJobsPerCaller();
    let openGate: () => void = () => undefined;
    world.stub.videoCreateGate = new Promise<void>((resolve) => {
      openGate = resolve;
    });

    const submissions = Array.from({ length: maximum + 2 }, () =>
      postVideos(apiRequest('POST', VIDEOS, { headers: alice.cookie, body: { prompt: 'a cat' } })),
    );
    await new Promise((resolve) => setTimeout(resolve, 50));
    openGate();
    const responses = await Promise.all(submissions);

    const statuses = responses.map((response) => response.status).sort();
    expect(statuses.filter((status) => status === 202)).toHaveLength(maximum);
    expect(statuses.filter((status) => status === 429)).toHaveLength(2);
    const stored = queryOne<{ total: number }>('SELECT COUNT(*) AS total FROM media_jobs');
    expect(Number(stored?.total)).toBe(maximum);
  });
});

/* ------------------------------------------------------------------ spec 5.9 */

describe('what a member is told when the operator has a problem (spec 5.9)', () => {
  const UPSTREAM_WORDS = 'ZZ-UPSTREAM-WORDS-ZZ';
  const NEUTRAL = 'this capability is temporarily unavailable; try again later';
  let world: MediaApiWorld;
  beforeEach(() => {
    world = beginMediaApiTest();
  });
  afterEach(() => world.dispose());

  it.each([
    ['a rejected key', 401],
    ['an empty wallet', 402],
    ['a model the account is not entitled to', 403],
    ['a wrong endpoint', 404],
  ])('answers_a_neutral_503_for_%s_and_quotes_nothing', async (_label, status) => {
    const { secret } = provisionCapability('ai_image');
    const upstreamBody = JSON.stringify({ error: { message: `${UPSTREAM_WORDS} ${secret}` } });
    world.stub.arkOverride = () => new Response(upstreamBody, { status });
    const alice = makeMember('alice');

    const response = await postImages(
      apiRequest('POST', IMAGES, { headers: alice.cookie, body: { prompt: 'a cat' } }),
    );

    expect(response.status).toBe(503);
    const text = await response.text();
    // The exact envelope still pins every byte the member sees: `retryable` is a fixed word
    // (the upstream answered, so nothing may be repeated), never a quote of the operator detail.
    expect(JSON.parse(text)).toEqual({
      error: { message: NEUTRAL, code: 'capability_unavailable', retryable: false },
    });
    const leaked = new RegExp(`HTTP ${status}|${UPSTREAM_WORDS}|${secret}|upstream`, 'i');
    expect(text).not.toMatch(leaked);
    expect(quotaUsed(resolveCaller(alice.cookie), 'ai_image')).toBe(0);
  });
});
