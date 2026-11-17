import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { POST as postImages } from '@/app/api/v1/media/images/generations/route';
import { POST as postVideos } from '@/app/api/v1/media/videos/generations/route';
import { execute, queryOne } from '@/lib/db';
import type { CapabilityId, MediaAssetRow } from '@/lib/media/types';
import { pngOfLength, pngOfSize } from '../assets/fixtures';
import {
  MISLABELLED_DATA_URI,
  STUB_HOSTS,
  apiRequest,
  assetUrlOf,
  beginMediaApiTest,
  makeAdministrator,
  makeMember,
  provisionCapability,
  quotaUsed,
  readData,
  readError,
  resolveCaller,
  storeTestAsset,
  type Account,
  type MediaApiWorld,
  type RecordedCall,
} from './fixtures';

const IMAGES = '/api/v1/media/images/generations';
const VIDEOS = '/api/v1/media/videos/generations';
const PUBLIC_FRAME = 'https://example.com/frame.png';
/** Larger than the 8 MiB the gateway is willing to inline as a reference. */
const OVERSIZED_REFERENCE_BYTES = 9 * 1024 * 1024;

/** A request field that carries a picture, and how a body is built around it. */
interface ReferenceField {
  field: string;
  capabilityId: CapabilityId;
  route: string;
  send: (headers: Record<string, string>, body: Record<string, unknown>) => Promise<Response>;
  /** The request body with `value` in this field (and whatever else the field needs). */
  bodyWith: (value: string) => Record<string, unknown>;
}

function imageSender(headers: Record<string, string>, body: Record<string, unknown>) {
  return postImages(apiRequest('POST', IMAGES, { headers, body }));
}

function videoSender(headers: Record<string, string>, body: Record<string, unknown>) {
  return postVideos(apiRequest('POST', VIDEOS, { headers, body }));
}

const REFERENCE_FIELDS: ReferenceField[] = [
  {
    field: 'referenceImage',
    capabilityId: 'ai_image',
    route: IMAGES,
    send: imageSender,
    bodyWith: (value) => ({ prompt: 'a cat', referenceImage: value }),
  },
  {
    field: 'firstFrameUrl',
    capabilityId: 'ai_video',
    route: VIDEOS,
    send: videoSender,
    bodyWith: (value) => ({ prompt: 'a cat', mode: 'keyframe', firstFrameUrl: value }),
  },
  {
    field: 'lastFrameUrl',
    capabilityId: 'ai_video',
    route: VIDEOS,
    send: videoSender,
    bodyWith: (value) => ({
      prompt: 'a cat',
      mode: 'keyframe',
      firstFrameUrl: PUBLIC_FRAME,
      lastFrameUrl: value,
    }),
  },
  {
    field: 'referenceImageUrls',
    capabilityId: 'ai_video',
    route: VIDEOS,
    send: videoSender,
    bodyWith: (value) => ({ prompt: 'a cat', mode: 'reference', referenceImageUrls: [value] }),
  },
];

/** What a client must never be able to make the gateway or the upstream reach. */
const HOSTILE_REFERENCES: Array<[string, string]> = [
  ['the cloud metadata address', 'http://169.254.169.254/latest/meta-data'],
  ['loopback', 'http://127.0.0.1/x'],
  ['an IPv4-mapped IPv6 loopback', 'http://[::ffff:127.0.0.1]/x'],
  ['a hex-spelled loopback', 'http://0x7f.1/x'],
  ['localhost', 'http://localhost/x'],
  ['a private network address', 'http://10.0.0.5/x'],
  ['a URL with credentials', 'http://user:secret@example.com/x'],
  ['an ftp URL', 'ftp://example.com/x'],
  ['a file URL', 'file:///etc/passwd'],
  ['a data URI whose bytes are not the declared type', MISLABELLED_DATA_URI],
  ['a data URI of a type that is not allowed', 'data:image/svg+xml;base64,PHN2Zz48L3N2Zz4='],
  ['a relative path that is not a site asset', '/etc/passwd'],
];

function arkCall(world: MediaApiWorld, pathname: string): RecordedCall {
  const call = world.stub.callsTo(STUB_HOSTS.ark).find((entry) => entry.pathname === pathname);
  if (!call) throw new Error(`the stub never saw ${pathname}`);
  return call;
}

describe('reference pictures that point at the network (AC-23)', () => {
  let world: MediaApiWorld;
  let alice: Account;
  beforeAll(() => {
    // MEDIA_ALLOW_PRIVATE_UPSTREAM is on: the client-URL rule must hold regardless.
    world = beginMediaApiTest();
    alice = makeMember('alice');
    provisionCapability('ai_image');
    provisionCapability('ai_video');
  });
  beforeEach(() => world.resetTraffic());
  afterAll(() => world.dispose());

  describe.each(REFERENCE_FIELDS)('in $field', (target) => {
    it('accepts_a_public_url_so_the_refusals_below_are_about_the_value', async () => {
      const response = await target.send(alice.cookie, target.bodyWith(PUBLIC_FRAME));

      expect([200, 202]).toContain(response.status);
    });

    it.each(HOSTILE_REFERENCES)('refuses_%s_before_any_contact', async (_label, value) => {
      const response = await target.send(alice.cookie, target.bodyWith(value));

      expect(response.status).toBe(400);
      const error = await readError(response);
      expect(error.code).toBe('invalid_request');
      expect(error.message).toContain(target.field);
      expect(world.stub.calls).toEqual([]);
      expect(world.dnsLookups).toEqual([]);
      expect(quotaUsed(resolveCaller(alice.cookie), target.capabilityId)).toBe(0);
    });
  });
});

/** A picture of a size a video accepts as a frame (RW-9); `salt` makes the bytes unique. */
const framePng = (salt: number): Uint8Array => pngOfSize(640, 480, 256, salt);

describe('reference pictures that are site assets (AC-29)', () => {
  let world: MediaApiWorld;
  let alice: Account;
  let picture: MediaAssetRow;
  beforeAll(() => {
    world = beginMediaApiTest();
    alice = makeMember('alice');
    provisionCapability('ai_image');
    provisionCapability('ai_video');
  });
  beforeEach(async () => {
    world.resetTraffic();
    picture = await storeTestAsset({
      bytes: framePng(21),
      owner: { userId: alice.user.id, apiKeyId: null },
    });
  });
  afterAll(() => world.dispose());

  function inlineForm(row: MediaAssetRow, bytes: Uint8Array): string {
    return `data:${row.mime};base64,${Buffer.from(bytes).toString('base64')}`;
  }

  it('hands_the_upstream_a_data_uri_for_an_image_reference_without_any_lookup_for_it', async () => {
    const response = await postImages(
      apiRequest('POST', IMAGES, {
        headers: alice.cookie,
        body: { prompt: 'a cat', referenceImage: assetUrlOf(picture) },
      }),
    );

    expect(response.status).toBe(200);
    const body = JSON.parse(arkCall(world, '/api/v3/images/generations').body ?? '{}');
    expect(body.image).toBe(inlineForm(picture, framePng(21)));
    // The only network traffic is the upstream call and the download of its result.
    expect(world.stub.calls.map((call) => call.host)).toEqual([STUB_HOSTS.ark, STUB_HOSTS.cdn]);
    expect(world.dnsLookups).toEqual([STUB_HOSTS.cdn]);
  });

  it('inlines_every_frame_and_stores_references_not_pictures_in_the_job', async () => {
    const last = await storeTestAsset({
      bytes: framePng(22),
      owner: { userId: alice.user.id, apiKeyId: null },
    });

    const response = await postVideos(
      apiRequest('POST', VIDEOS, {
        headers: alice.cookie,
        body: {
          prompt: 'a cat',
          mode: 'keyframe',
          firstFrameUrl: assetUrlOf(picture),
          lastFrameUrl: assetUrlOf(last),
        },
      }),
    );

    expect(response.status).toBe(202);
    const { job } = await readData<{ job: { id: string } }>(response);
    const created = JSON.parse(arkCall(world, '/api/v3/contents/generations/tasks').body ?? '{}');
    const sent = created.content.filter((part: { type: string }) => part.type === 'image_url');
    expect(sent.map((part: { image_url: { url: string } }) => part.image_url.url)).toEqual([
      inlineForm(picture, framePng(21)),
      inlineForm(last, framePng(22)),
    ]);
    const stored = queryOne<{ params_json: string }>(
      'SELECT params_json FROM media_jobs WHERE id = ?',
      [job.id],
    );
    const params = JSON.parse(stored?.params_json ?? '{}');
    expect(params.firstFrame).toEqual({ type: 'asset', id: picture.id });
    expect(params.lastFrame).toEqual({ type: 'asset', id: last.id });
    expect(stored?.params_json).not.toMatch(/base64|data:/);
    expect(world.dnsLookups).toEqual([]);
  });

  it('inlines_a_reference_list_in_reference_mode', async () => {
    const response = await postVideos(
      apiRequest('POST', VIDEOS, {
        headers: alice.cookie,
        body: { prompt: 'a cat', mode: 'reference', referenceImageUrls: [assetUrlOf(picture)] },
      }),
    );

    expect(response.status).toBe(202);
    const created = JSON.parse(arkCall(world, '/api/v3/contents/generations/tasks').body ?? '{}');
    expect(JSON.stringify(created.content)).toContain(inlineForm(picture, framePng(21)));
    expect(world.dnsLookups).toEqual([]);
  });

  describe.each(REFERENCE_FIELDS)('in $field', (target) => {
    async function expectInvalidReference(value: string): Promise<void> {
      const response = await target.send(alice.cookie, target.bodyWith(value));

      expect(response.status).toBe(400);
      const error = await readError(response);
      expect(error.code).toBe('invalid_request');
      expect(world.stub.calls).toEqual([]);
      expect(world.dnsLookups).toEqual([]);
    }

    it('refuses_an_asset_of_another_account_as_a_bad_field_not_a_missing_resource', async () => {
      const bob = makeMember('bob');
      const bobs = await storeTestAsset({ owner: { userId: bob.user.id, apiKeyId: null } });

      await expectInvalidReference(assetUrlOf(bobs));
    });

    it('refuses_an_asset_that_does_not_exist_with_a_400_and_not_a_404', async () => {
      await expectInvalidReference(`/api/v1/media/assets/${crypto.randomUUID()}`);
    });

    it('refuses_an_asset_that_is_not_an_image', async () => {
      const sound = await storeTestAsset({
        kind: 'audio',
        owner: { userId: alice.user.id, apiKeyId: null },
      });

      await expectInvalidReference(assetUrlOf(sound));
    });

    it('refuses_an_asset_its_owner_has_deleted', async () => {
      execute('UPDATE media_assets SET deleted_at = ? WHERE id = ?', [Date.now(), picture.id]);

      await expectInvalidReference(assetUrlOf(picture));
    });

    it.each([
      ['a malformed id', '/api/v1/media/assets/not-a-uuid'],
      ['a trailing path', `/api/v1/media/assets/${crypto.randomUUID()}/extra`],
      ['a query string', `/api/v1/media/assets/${crypto.randomUUID()}?x=1`],
      ['a protocol-relative URL', '//evil.example/x.png'],
    ])('refuses_%s_that_only_looks_like_a_site_asset', async (_label, value) => {
      await expectInvalidReference(value);
    });
  });

  it('refuses_a_reference_larger_than_the_inline_limit', async () => {
    const huge = await storeTestAsset({
      bytes: pngOfLength(OVERSIZED_REFERENCE_BYTES, 3),
      owner: { userId: alice.user.id, apiKeyId: null },
    });

    const response = await postImages(
      apiRequest('POST', IMAGES, {
        headers: alice.cookie,
        body: { prompt: 'a cat', referenceImage: assetUrlOf(huge) },
      }),
    );

    expect(response.status).toBe(400);
    const error = await readError(response);
    expect(error.code).toBe('invalid_request');
    expect(error.field).toBe('referenceImage');
    expect(world.stub.calls).toEqual([]);
  });

  it('lets_an_administrator_use_the_asset_of_any_account_as_a_reference', async () => {
    const response = await postImages(
      apiRequest('POST', IMAGES, {
        headers: makeAdministrator().cookie,
        body: { prompt: 'a cat', referenceImage: assetUrlOf(picture) },
      }),
    );

    expect(response.status).toBe(200);
  });
});
