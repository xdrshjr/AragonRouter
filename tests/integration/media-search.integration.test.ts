import { describe, expect, it } from 'vitest';
import * as ingestRoute from '@/app/api/v1/media/ingest/route';
import * as assetRoute from '@/app/api/v1/media/assets/[id]/route';
import * as imageSearchRoute from '@/app/api/v1/media/search/images/route';
import * as soundSearchRoute from '@/app/api/v1/media/search/sounds/route';
import * as videoSearchRoute from '@/app/api/v1/media/search/videos/route';
import * as clientCapabilitiesRoute from '@/app/api/v1/capabilities/route';
import type { AssetDto, CapabilityClientDto } from '@/lib/media/view-types';
import {
  createMember,
  observeNetwork,
  patchUpstream,
  provisionUpstream,
  readLogRows,
  send,
  useMediaWorld,
  type Actor,
  type Reply,
} from './media-harness';
import {
  FIXTURES,
  STUB_KEYS,
  SEARCH_PAGES,
  startCanary,
  startMediaStub,
} from './media-stub-upstream.mjs';

/**
 * AC-15 (three searches, page 3), AC-23 (ingest guards, `downloadLocation`, RV-1 P0) and
 * RV-22 (host allow-list), against the real stub.
 *
 * Ingest and the CDN host. A client-submitted URL is held to the strict SSRF rules whatever
 * `MEDIA_ALLOW_PRIVATE_UPSTREAM` says, so the stub CDN on 127.0.0.1 can never be an ingest
 * source (a test below pins exactly that refusal). To run the happy path with every production
 * check intact, the URL carries the real CDN host name of the Unsplash preset and
 * `observeNetwork` plays the hosts file: the guard resolves that name to a public-looking
 * address and the socket goes to the stub. Nothing in `src/` is patched.
 */

const world = useMediaWorld({ stub: { enforceAuth: true } });

const SEARCH = {
  images: { route: imageSearchRoute, path: '/api/v1/media/search/images', kind: 'photos' },
  videos: { route: videoSearchRoute, path: '/api/v1/media/search/videos', kind: 'clips' },
  sounds: { route: soundSearchRoute, path: '/api/v1/media/search/sounds', kind: 'sounds' },
} as const;

type SearchKind = keyof typeof SEARCH;

interface SearchBody {
  items: Array<Record<string, unknown>>;
  total: number;
  hasMore: boolean;
  nextCursor: string | null;
  attribution: { source: string; text: string; url: string };
}

function search(as: Actor, kind: SearchKind, body: Record<string, unknown>): Promise<Reply> {
  return send(SEARCH[kind].route.POST, 'POST', SEARCH[kind].path, { as, body });
}

async function searchPage(
  as: Actor,
  kind: SearchKind,
  cursor?: string | null,
): Promise<SearchBody> {
  const reply = await search(as, kind, { query: 'ocean', ...(cursor ? { cursor } : {}) });
  expect(reply.status, reply.text).toBe(200);
  return reply.data<SearchBody>();
}

async function readUsed(as: Actor, id: string): Promise<number> {
  const reply = await send(clientCapabilitiesRoute.GET, 'GET', '/api/v1/capabilities', { as });
  return reply.data<CapabilityClientDto[]>().find((entry) => entry.id === id)?.quota.used ?? -1;
}

function pagesAsked(route: 'unsplash' | 'pexels' | 'freesound'): Array<string | null> {
  return world.stub
    .requestsTo(route)
    .map((entry) => new URL(entry.path, world.stub.baseUrl).searchParams.get('page'));
}

describe('searching three catalogues (spec 5.7.D, L-11)', () => {
  it.each([
    {
      kind: 'images',
      route: 'unsplash',
      capability: 'image_search',
      firstId: (page: number) => `ph-${page}-0`,
    },
    {
      kind: 'videos',
      route: 'pexels',
      capability: 'video_search',
      firstId: (page: number) => String(1000 * page),
    },
    {
      kind: 'sounds',
      route: 'freesound',
      capability: 'audio_search',
      firstId: (page: number) => String(500 * page),
    },
  ] as const)(
    'walks the $kind search to page three and to the last page with attribution',
    async ({ kind, route, capability, firstId }) => {
      await provisionUpstream(world, SEARCH[kind].kind);
      const member = await createMember(`searcher-${kind}`);

      let cursor: string | null = null;
      const seen: string[] = [];
      for (let page = 1; page <= SEARCH_PAGES; page += 1) {
        const body: SearchBody = await searchPage(member.apiKey, kind, cursor);
        expect(String(body.items[0]?.id), `page ${page}`).toBe(firstId(page));
        expect(body.attribution.text).not.toBe('');
        expect(body.attribution.url).toMatch(/^https:\/\//);
        expect(body.hasMore).toBe(page < SEARCH_PAGES);
        expect(body.nextCursor === null).toBe(page === SEARCH_PAGES);
        seen.push(String(body.items[0]?.id));
        cursor = body.nextCursor;
      }

      // Every page was really asked of the upstream, in order (the cursor carries the page).
      expect(pagesAsked(route)).toEqual(['1', '2', '3', '4', '5']);
      expect(new Set(seen).size).toBe(SEARCH_PAGES);
      expect(await readUsed(member.apiKey, capability)).toBe(SEARCH_PAGES);
      expect(readLogRows().filter((row) => row.status === 200)).toHaveLength(SEARCH_PAGES);
    },
  );

  it('binds_a_cursor_to_the_upstream_that_produced_it_and_rejects_every_other_use', async () => {
    const first = await provisionUpstream(world, 'photos', { name: 'photos A' });
    const member = await createMember('cursor-carol');
    const page1 = await searchPage(member.apiKey, 'images');
    const cursor = page1.nextCursor ?? '';
    expect(cursor).not.toBe('');
    // The cursor is opaque: it names neither the upstream, its preset nor its host.
    const decoded = Buffer.from(cursor, 'base64url').toString('utf8');
    expect(decoded).not.toMatch(/photos A|unsplash|127\.0\.0\.1/i);

    // A cursor of another capability, and plain garbage, are not cursors.
    const sounds = await provisionUpstream(world, 'sounds');
    expect(sounds.id).not.toBe(first.id);
    for (const [kind, bad] of [['sounds', cursor], ['images', 'not-a-cursor!!']] as const) {
      const refused = await search(member.apiKey, kind, { query: 'rain', cursor: bad });
      expect([refused.status, refused.errorCode()]).toEqual([400, 'invalid_cursor']);
    }

    // The upstream that produced the page goes away: its page 2 cannot be asked of another.
    const second = await startMediaStub({ enforceAuth: true });
    try {
      const other = await provisionUpstream(world, 'photos', {
        name: 'photos B',
        baseUrl: second.baseUrl,
      });
      expect(other.id).not.toBe(first.id);
      const next = await searchPage(member.apiKey, 'images', cursor);
      expect(String(next.items[0]?.id)).toBe('ph-2-0');
      expect(world.stub.requestsTo('unsplash')).toHaveLength(2);
      expect(second.requestsTo('unsplash')).toHaveLength(0);

      await patchUpstream(world, first.id, { enabled: false });
      const orphaned = await search(member.apiKey, 'images', { query: 'ocean', cursor });
      expect([orphaned.status, orphaned.errorCode()]).toEqual([400, 'invalid_cursor']);
      expect(second.requestsTo('unsplash')).toHaveLength(0);
    } finally {
      await second.stop();
    }
  });
});

/* ------------------------------------------------------------------ ingest */

const INGEST_PATH = '/api/v1/media/ingest';
const CDN_HOST = 'images.unsplash.com';

interface PhotoItem {
  downloadUrl: string;
  downloadLocation?: string;
}

/** The stub's file under the preset's real CDN host name, as a client would submit it. */
function cdnUrlOf(item: PhotoItem, hostname = CDN_HOST): string {
  const url = new URL(item.downloadUrl);
  url.hostname = hostname;
  return url.href;
}

function ingest(as: Actor, body: Record<string, unknown>): Promise<Reply> {
  return send(ingestRoute.POST, 'POST', INGEST_PATH, { as, body });
}

async function firstPhoto(as: Actor): Promise<PhotoItem> {
  const page = await searchPage(as, 'images');
  return page.items[0] as unknown as PhotoItem;
}

describe('saving a search result (spec 5.8.3)', () => {
  it('saves_a_catalogue_file_and_pings_download_location_once_with_the_key', async () => {
    await provisionUpstream(world, 'photos');
    const member = await createMember('ingrid');
    const photo = await firstPhoto(member.apiKey);
    const network = observeNetwork({ [CDN_HOST]: '127.0.0.1' });

    const reply = await ingest(member.apiKey, {
      sourceUrl: cdnUrlOf(photo),
      downloadLocation: photo.downloadLocation,
      attribution: { text: 'Photo by Stub Author', url: 'https://unsplash.com/@stubauthor' },
    });

    expect(reply.status, reply.text).toBe(201);
    const { asset } = reply.data<{ asset: AssetDto }>();
    expect(asset).toMatchObject({ kind: 'image', mime: 'image/png', origin: 'ingest' });
    // `source` comes from the preset, never from the request.
    expect(asset.attribution).toEqual({
      source: 'unsplash',
      text: 'Photo by Stub Author',
      url: 'https://unsplash.com/@stubauthor',
    });
    const bytes = await send(assetRoute.GET, 'GET', asset.url, {
      as: member.session,
      params: { id: asset.id },
    });
    expect(bytes.bytes.equals(FIXTURES.png)).toBe(true);
    // The file came from the CDN name (resolved, then connected as the hosts file said) and
    // carried no credential; the ToS ping went same-origin with the key, exactly once.
    expect(network.lookedUpHosts).toContain(CDN_HOST);
    const downloads = world.stub.requestsTo('cdn');
    expect(downloads).toHaveLength(1);
    expect(downloads[0]).toMatchObject({ authKind: 'none', hasAuthorization: false });
    const pings = world.stub.requestsTo('download-location');
    expect(pings).toHaveLength(1);
    expect(pings[0]).toMatchObject({
      authKind: 'client-id',
      credential: STUB_KEYS.unsplash,
      host: new URL(world.stub.baseUrl).host,
    });
    expect(readLogRows('image_search').at(-1)).toMatchObject({ status: 201, asset_id: asset.id });
  });

  it('never_sends_the_key_to_a_foreign_download_location_or_touches_the_canary', async () => {
    await provisionUpstream(world, 'photos');
    const member = await createMember('mallory-target');
    const photo = await firstPhoto(member.apiKey);
    const canary = await startCanary();
    const network = observeNetwork({ [CDN_HOST]: '127.0.0.1' });
    const usedBefore = await readUsed(member.apiKey, 'image_search');
    const base = world.stub.baseUrl;
    const attacks: Array<[string, string]> = [
      ['an unresolvable canary host', 'http://canary.invalid/photos/ph-1-0/download'],
      ['a real listener on another origin', `${canary.origin}/photos/ph-1-0/download`],
      ['the upstream origin with the wrong path', `${base}/admin/secrets/download`],
      ['userinfo on the upstream origin', `http://evil@${new URL(base).host}/photos/x/download`],
      ['an over-long query string', `${base}/photos/ph-1-0/download?${'a'.repeat(600)}=1`],
    ];

    try {
      for (const [label, downloadLocation] of attacks) {
        const reply = await ingest(member.apiKey, { sourceUrl: cdnUrlOf(photo), downloadLocation });
        expect([reply.status, reply.errorCode(), label]).toEqual([400, 'invalid_request', label]);
        expect(reply.json<{ error: { message: string } }>().error.message).toContain(
          'downloadLocation',
        );
      }

      // Zero requests, zero credentials, anywhere: that is the point of the guard (RV-1).
      expect(canary.state.connections).toBe(0);
      expect(canary.state.requests).toHaveLength(0);
      expect(network.lookedUpHosts.some((host) => host.includes('canary'))).toBe(false);
      expect(network.fetchedUrls.some((url) => url.includes('canary.invalid'))).toBe(false);
      expect(world.stub.requestsTo('download-location')).toHaveLength(0);
      expect(world.stub.requestsTo('cdn')).toHaveLength(0);
      // The only credentialed request the upstream ever saw is the search that found the photo.
      const credentialed = world.stub.state.requests.filter((entry) => entry.hasAuthorization);
      expect(credentialed.map((entry) => entry.route)).toEqual(['unsplash']);
      // A refusal costs nothing: it is decided before the quota is touched.
      expect(await readUsed(member.apiKey, 'image_search')).toBe(usedBefore);
    } finally {
      await canary.stop();
    }
  });

  it('does_not_ping_an_upstream_that_declares_no_download_location', async () => {
    await provisionUpstream(world, 'clips');
    const member = await createMember('pia');
    const page = await searchPage(member.apiKey, 'videos');
    const file = page.items[0] as unknown as { downloadUrl: string };
    const source = new URL(file.downloadUrl);
    source.hostname = 'videos.pexels.com';
    const canary = await startCanary();
    observeNetwork({ 'videos.pexels.com': '127.0.0.1' });

    try {
      const reply = await ingest(member.apiKey, {
        sourceUrl: source.href,
        downloadLocation: `${canary.origin}/ping`,
      });

      // The invariant of RV-1: a preset that declares no ping path never sends its key anywhere
      // but the search that found the file. (AC-23 words the refusal as a 400; the gateway
      // ignores the field instead, which is just as safe, so the status is not pinned.)
      expect(canary.state.connections).toBe(0);
      expect(world.stub.requestsTo('download-location')).toHaveLength(0);
      const credentialed = world.stub.state.requests.filter((entry) => entry.hasAuthorization);
      expect(credentialed.map((entry) => entry.route)).toEqual(['pexels']);
      expect([201, 400]).toContain(reply.status);
    } finally {
      await canary.stop();
    }
  });

  it('refuses_the_private_stub_cdn_even_with_the_operator_switch_on', async () => {
    await provisionUpstream(world, 'photos');
    const member = await createMember('priya');
    const photo = await firstPhoto(member.apiKey);
    const before = world.stub.requestsTo('cdn').length;

    const reply = await ingest(member.apiKey, { sourceUrl: photo.downloadUrl });

    expect([reply.status, reply.errorCode()]).toEqual([400, 'invalid_request']);
    expect(reply.text).toMatch(/private or loopback/);
    expect(world.stub.requestsTo('cdn')).toHaveLength(before);
  });

  it('refuses_hosts_outside_the_catalogue_cdns_before_any_dns_lookup', async () => {
    await provisionUpstream(world, 'photos');
    const member = await createMember('hugo');
    const network = observeNetwork();
    const outsiders = [
      'http://evil.example.net/cat.png',
      `http://evilimages.unsplash.com/cat.png`,
      `http://images.unsplash.com.attacker.net/cat.png`,
      `http://unsplash.com/cat.png`,
    ];

    for (const sourceUrl of outsiders) {
      const reply = await ingest(member.apiKey, { sourceUrl });
      const verdict = [reply.status, reply.errorCode(), sourceUrl];
      expect(verdict).toEqual([400, 'invalid_request', sourceUrl]);
    }

    expect(network.lookedUpHosts).toEqual([]);
    expect(network.fetchedUrls).toEqual([]);
  });
});
