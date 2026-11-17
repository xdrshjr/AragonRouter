/**
 * Shared fixtures of the route-level media tests. Not a test file (no `.test.` in the name).
 *
 * The tests here call the REAL route handlers with real `Request` objects against a real
 * in-memory database. The only things replaced are the two edges of the process: the global
 * `fetch` (every upstream and CDN is `UpstreamStub`) and the DNS resolver (a recorder that
 * answers "public address"), so a test can prove what the gateway did *not* contact.
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { vi } from 'vitest';
import { createApiKey, createApiKeyForActor } from '@/lib/apikeys';
import { authorizeMediaCaller } from '@/lib/api-helpers';
import { execute, queryAll } from '@/lib/db';
import { resetAccessStateForTests } from '@/lib/media/access';
import { storeAssetFromBytes } from '@/lib/media/assets/store';
import { createProvider } from '@/lib/media/providers/crud';
import { getQuotaView } from '@/lib/media/quota';
import type {
  AssetKind,
  AssetOrigin,
  CapabilityId,
  MediaAssetRow,
  MediaCaller,
} from '@/lib/media/types';
import type { UserPublic, UserTier } from '@/lib/types';
import { getUserById } from '@/lib/users';
import {
  adminHeaders,
  bootstrapAdmin,
  createMemberUser,
  memberHeaders,
  readJson,
} from '../../test-helpers';
import { buildMp3, padTo, pngOfLength } from '../assets/fixtures';
import { ADMIN_CONTEXT, addCredential, keyFor, resetMediaPool } from '../pool-fixtures';

/* ------------------------------------------------------------------ hosts */

/** Hosts the stub answers for; none of them exists, which is the point. */
export const STUB_HOSTS = {
  ark: 'ark.stub',
  cdn: 'cdn.stub',
  tts: 'tts.stub',
  unsplash: 'unsplash.stub',
  pexels: 'pexels.stub',
  freesound: 'freesound.stub',
  /** The real CDN host of Unsplash: `ingest.sourceUrl` must be hosted here. */
  unsplashCdn: 'images.unsplash.com',
  /** A catalogue CDN host of Pexels, a preset that declares no download-location ping. */
  pexelsCdn: 'images.pexels.com',
  /** Nothing may ever be sent here: a request to it is a security failure. */
  canary: 'canary.invalid',
} as const;

export function stubUrl(host: string): string {
  return `http://${host}`;
}

export const CANARY_URL = stubUrl(STUB_HOSTS.canary);

/** Claims to be a PNG but starts with the JPEG magic number: the sniff must catch it. */
export const MISLABELLED_DATA_URI = `data:image/png;base64,${Buffer.from([
  0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10,
]).toString('base64')}`;

/* ------------------------------------------------------------------ upstream stub */

/** One request the stub received. */
export interface RecordedCall {
  url: string;
  host: string;
  pathname: string;
  search: string;
  method: string;
  headers: Record<string, string>;
  body: string | null;
}

/** The mp3 every speech answer carries; it has a real magic number. */
export const SPEECH_AUDIO = padTo(buildMp3(), 256, 3);

const SEARCH_PAGES = 3;

function jsonOk(payload: unknown): Response {
  return new Response(JSON.stringify(payload), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  });
}

function imageResponse(call: RecordedCall): Response {
  const bytes = call.pathname.includes('/big/')
    ? pngOfLength(Number(new URLSearchParams(call.search).get('bytes') ?? '2048'), 7)
    : pngOfLength(96, Number(call.pathname.replace(/\D/g, '')) || 1);
  return new Response(new Uint8Array(bytes), {
    status: 200,
    headers: { 'content-type': 'image/png', 'content-length': String(bytes.length) },
  });
}

function htmlResponse(): Response {
  const page = '<!doctype html><html><body>an error page</body></html>';
  return new Response(page, { status: 200, headers: { 'content-type': 'text/html' } });
}

function vectorResponse(): Response {
  const svg = '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>';
  return new Response(svg, { status: 200, headers: { 'content-type': 'image/svg+xml' } });
}

function pageOf(call: RecordedCall): number {
  return Number(new URLSearchParams(call.search).get('page') ?? '1');
}

function photoSearchPage(call: RecordedCall): Response {
  const page = pageOf(call);
  const photo = {
    id: `photo-${page}`,
    width: 640,
    height: 480,
    color: '#336699',
    description: `photo on page ${page}`,
    urls: {
      small: `https://${STUB_HOSTS.unsplashCdn}/photo-${page}-s`,
      regular: `https://${STUB_HOSTS.unsplashCdn}/photo-${page}-r`,
      full: `https://${STUB_HOSTS.unsplashCdn}/photo-${page}-f`,
    },
    links: {
      html: `https://unsplash.com/photos/photo-${page}`,
      download_location: `${stubUrl(STUB_HOSTS.unsplash)}/photos/photo-${page}/download`,
    },
    user: { name: 'Ada', username: 'ada' },
  };
  return jsonOk({ total: 60, total_pages: SEARCH_PAGES, results: [photo] });
}

function videoSearchPage(call: RecordedCall): Response {
  const page = pageOf(call);
  const file = {
    id: 1,
    quality: 'hd',
    file_type: 'video/mp4',
    width: 1280,
    height: 720,
    link: `https://videos.pexels.com/video-files/${page}/1280x720.mp4`,
  };
  const video = {
    id: 1000 + page,
    width: 1280,
    height: 720,
    url: `https://www.pexels.com/video/${page}/`,
    image: `https://images.pexels.com/videos/${page}/p.jpg`,
    duration: 8,
    user: { name: 'Bo', url: 'https://www.pexels.com/@bo' },
    video_files: [file],
  };
  const following = `https://api.pexels.com/videos/search/?page=${page + 1}`;
  const next = page < SEARCH_PAGES ? following : null;
  return jsonOk({ total_results: 30, next_page: next, videos: [video] });
}

function soundSearchPage(call: RecordedCall): Response {
  const page = pageOf(call);
  const sound = {
    id: 2000 + page,
    name: `rain ${page}.wav`,
    description: 'rain',
    username: 'Cy',
    duration: 4.5,
    previews: { 'preview-hq-mp3': `https://cdn.freesound.org/previews/${page}-hq.mp3` },
    images: {},
    license: 'http://creativecommons.org/licenses/by/4.0/',
    tags: ['rain'],
    filesize: 1000,
    type: 'wav',
    channels: 1,
    bitrate: 0,
    samplerate: 44100,
    num_downloads: 1,
  };
  const following = `https://freesound.org/apiv2/search/text/?page=${page + 1}`;
  const next = page < SEARCH_PAGES ? following : null;
  return jsonOk({ count: 30, next, previous: null, results: [sound] });
}

/**
 * A scripted world of upstreams. Every call is recorded; behaviour knobs are plain fields a
 * test sets before it sends a request.
 */
export class UpstreamStub {
  readonly calls: RecordedCall[] = [];
  /** 0-based order numbers of image creations the upstream refuses as moderated. */
  readonly moderatedImageCalls = new Set<number>();
  /** While set, a video creation does not answer until this resolves (the RV-6 race). */
  videoCreateGate: Promise<void> | null = null;
  /** The NDJSON lines a speech call answers with. */
  speechFrames: string[] = defaultSpeechFrames();
  /** When set and it returns a response, it replaces the answer of the ARK host. */
  arkOverride: ((call: RecordedCall) => Response | null) | null = null;
  /** When set, the upstream's own download-location endpoint answers with a redirect here. */
  downloadPingRedirectTo: string | null = null;
  private imageCreations = 0;
  private videoCreations = 0;

  /** The function installed as the global `fetch`. */
  readonly fetch = async (input: unknown, init?: RequestInit): Promise<Response> => {
    const url = input instanceof URL ? input.href : String(input);
    const parsed = new URL(url);
    const headers: Record<string, string> = {};
    new Headers(init?.headers).forEach((value, name) => {
      headers[name.toLowerCase()] = value;
    });
    const call: RecordedCall = {
      url,
      host: parsed.hostname,
      pathname: parsed.pathname,
      search: parsed.search,
      method: init?.method ?? 'GET',
      headers,
      body: typeof init?.body === 'string' ? init.body : null,
    };
    this.calls.push(call);
    return this.answer(call);
  };

  /** Calls whose host is `host`. */
  callsTo(host: string): RecordedCall[] {
    return this.calls.filter((call) => call.host === host);
  }

  /** Calls that carried any `Authorization` / `x-api-key` style credential header. */
  authenticatedCalls(): RecordedCall[] {
    return this.calls.filter(
      (call) => call.headers.authorization !== undefined || call.headers['x-api-key'] !== undefined,
    );
  }

  private async answer(call: RecordedCall): Promise<Response> {
    switch (call.host) {
      case STUB_HOSTS.ark:
        return this.answerArk(call);
      case STUB_HOSTS.cdn:
      case STUB_HOSTS.unsplashCdn:
      case STUB_HOSTS.pexelsCdn:
        return this.answerCdn(call);
      case STUB_HOSTS.tts:
        return new Response(`${this.speechFrames.join('\n')}\n`, {
          status: 200,
          headers: { 'content-type': 'application/x-ndjson' },
        });
      case STUB_HOSTS.unsplash:
        return this.answerUnsplash(call);
      case STUB_HOSTS.pexels:
        return videoSearchPage(call);
      case STUB_HOSTS.freesound:
        return soundSearchPage(call);
      default:
        return new Response('the stub does not serve this host', { status: 500 });
    }
  }

  private answerCdn(call: RecordedCall): Response {
    if (call.pathname.endsWith('.svg')) return vectorResponse();
    if (call.pathname.endsWith('.html')) return htmlResponse();
    return imageResponse(call);
  }

  private answerUnsplash(call: RecordedCall): Response {
    if (call.pathname === '/search/photos') return photoSearchPage(call);
    if (this.downloadPingRedirectTo !== null) {
      const headers = { location: this.downloadPingRedirectTo };
      return new Response(null, { status: 302, headers });
    }
    return jsonOk({ url: 'x' });
  }

  private async answerArk(call: RecordedCall): Promise<Response> {
    const overridden = this.arkOverride?.(call) ?? null;
    if (overridden !== null) return overridden;
    if (call.pathname === '/api/v3/images/generations') {
      const order = this.imageCreations;
      this.imageCreations += 1;
      if (this.moderatedImageCalls.has(order)) {
        const refusal = {
          error: { code: 'SensitiveContentDetected', message: 'sensitive content' },
        };
        return new Response(JSON.stringify(refusal), { status: 400 });
      }
      return jsonOk({ data: [{ url: `${stubUrl(STUB_HOSTS.cdn)}/img/${order + 1}.png` }] });
    }
    if (call.method === 'POST' && call.pathname === '/api/v3/contents/generations/tasks') {
      this.videoCreations += 1;
      await this.videoCreateGate;
      return jsonOk({ id: `cgt-stub-${this.videoCreations}` });
    }
    return new Response('the stub has no such ARK endpoint', { status: 404 });
  }
}

/** The two success frames a normal synthesis ends with. */
function defaultSpeechFrames(): string[] {
  const audio = Buffer.from(SPEECH_AUDIO).toString('base64');
  return [
    JSON.stringify({ code: 0, message: 'ok', data: audio }),
    JSON.stringify({ code: 20_000_000, message: 'ok' }),
  ];
}

/* ------------------------------------------------------------------ the test world */

/** What a test gets back from {@link beginMediaApiTest}. */
export interface MediaApiWorld {
  assetsRoot: string;
  stub: UpstreamStub;
  /** Every host the gateway asked the resolver about, in order. */
  dnsLookups: string[];
  /**
   * For a suite that builds one world in `beforeAll` (account creation is slow) and runs
   * many tests in it: forget recorded traffic, spent quota and jobs, and re-arm the DNS
   * recorder, which `restoreMocks` removes before every test.
   */
  resetTraffic: () => void;
  /** Undo everything {@link beginMediaApiTest} installed. */
  dispose: () => void;
}

type BuiltinLoader = (id: string) => unknown;

/** Answer `node:dns/promises` with a recorder that resolves every host to a public address. */
function installFakeDns(lookups: string[]): void {
  const runtime = process as NodeJS.Process & { getBuiltinModule: BuiltinLoader };
  const original = runtime.getBuiltinModule.bind(process) as BuiltinLoader;
  vi.spyOn(runtime, 'getBuiltinModule').mockImplementation((id: string) => {
    if (id !== 'node:dns/promises') return original(id);
    return {
      lookup: async (host: string) => {
        lookups.push(host);
        return [{ address: '93.184.216.34', family: 4 }];
      },
    };
  });
}

const OWNED_ENV = ['MEDIA_ASSETS_DIR', 'MEDIA_ALLOW_PRIVATE_UPSTREAM'];

/**
 * Fresh database, temp asset directory, stubbed `fetch` and DNS. Call it in `beforeEach` and
 * call `dispose()` from `afterEach`.
 *
 * @param env extra media environment variables for this test (`MEDIA_USER_STORAGE_MB` ...).
 */
export function beginMediaApiTest(env: Record<string, string> = {}): MediaApiWorld {
  resetMediaPool();
  resetAccessStateForTests();
  const assetsRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'media-api-'));
  const applied = { MEDIA_ASSETS_DIR: assetsRoot, MEDIA_ALLOW_PRIVATE_UPSTREAM: 'on', ...env };
  for (const [name, value] of Object.entries(applied)) process.env[name] = value;
  const stub = new UpstreamStub();
  vi.stubGlobal('fetch', stub.fetch);
  const dnsLookups: string[] = [];
  installFakeDns(dnsLookups);
  return {
    assetsRoot,
    stub,
    dnsLookups,
    resetTraffic: () => {
      stub.calls.length = 0;
      dnsLookups.length = 0;
      installFakeDns(dnsLookups);
      execute('DELETE FROM capability_quotas');
      execute('DELETE FROM media_jobs');
      resetAccessStateForTests();
    },
    dispose: () => {
      vi.unstubAllGlobals();
      vi.restoreAllMocks();
      fs.rmSync(assetsRoot, { recursive: true, force: true });
      for (const name of [...OWNED_ENV, ...Object.keys(env)]) delete process.env[name];
    },
  };
}

/* ------------------------------------------------------------------ upstreams */

const PRESET_OF: Record<CapabilityId, string> = {
  ai_image: 'ark-seedream',
  ai_video: 'ark-seedance',
  tts: 'volcano-tts',
  image_search: 'unsplash',
  video_search: 'pexels',
  audio_search: 'freesound',
};

/** The preset a capability's upstream is created with. */
export function presetOf(capabilityId: CapabilityId): string {
  return PRESET_OF[capabilityId];
}

const HOST_OF: Record<CapabilityId, string> = {
  ai_image: STUB_HOSTS.ark,
  ai_video: STUB_HOSTS.ark,
  tts: STUB_HOSTS.tts,
  image_search: STUB_HOSTS.unsplash,
  video_search: STUB_HOSTS.pexels,
  audio_search: STUB_HOSTS.freesound,
};

/** An upstream the fixtures created, with the plaintext key of its one credential. */
export interface ProvisionedUpstream {
  providerId: string;
  credentialId: string;
  secret: string;
}

/**
 * Create an enabled upstream with one healthy credential, which makes the capability
 * `ready`. `baseUrl` defaults to the stub host of the capability; pass {@link CANARY_URL}
 * to prove that a refused request never reached an upstream.
 */
export function provisionCapability(
  capabilityId: CapabilityId,
  options: { baseUrl?: string; tag?: string; name?: string } = {},
): ProvisionedUpstream {
  const tag = options.tag ?? capabilityId;
  const provider = createProvider(
    {
      capabilityId,
      preset: PRESET_OF[capabilityId],
      name: options.name ?? `Stub ${capabilityId}`,
      baseUrl: options.baseUrl ?? stubUrl(HOST_OF[capabilityId]),
    },
    ADMIN_CONTEXT,
  );
  const credential = addCredential(provider.id, tag);
  return { providerId: provider.id, credentialId: credential.id, secret: keyFor(tag) };
}

/* ------------------------------------------------------------------ people */

/** A signed-in account: the user row and the headers of a browser session. */
export interface Account {
  user: UserPublic;
  cookie: Record<string, string>;
}

/** A member (or any role the helper makes) with a live session cookie. */
export function makeMember(username: string, options: { tier?: UserTier } = {}): Account {
  const user = createMemberUser(username, options.tier ? { tier: options.tier } : {});
  return { user, cookie: memberHeaders(user) };
}

/** The bootstrap administrator with a live session cookie. */
export function makeAdministrator(): Account {
  const admin = bootstrapAdmin();
  const user = getUserById(admin.id);
  if (!user) throw new Error('fixture: the bootstrap administrator has no row');
  return { user, cookie: adminHeaders() };
}

/** An `ar-` key and the header that presents it. */
export interface IssuedKey {
  id: string;
  secret: string;
  headers: Record<string, string>;
}

let keySequence = 0;

/** A key owned by `owner`; `null` makes a system-level key (no account, not an admin). */
export function issueKey(owner: UserPublic | null): IssuedKey {
  keySequence += 1;
  const id = `key-fixture-${keySequence}`;
  const created = owner
    ? createApiKeyForActor(`key ${keySequence}`, { userId: owner.id, role: owner.role }, id, {
        ownerUserId: owner.id,
      })
    : createApiKey(`system key ${keySequence}`, id);
  return { id, secret: created.key, headers: { 'x-api-key': created.key } };
}

/* ------------------------------------------------------------------ requests */

export interface RequestInitLite {
  headers?: Record<string, string>;
  body?: unknown;
}

/** A request the way an HTTP client sends it; JSON bodies get their content type. */
export function apiRequest(method: string, route: string, init: RequestInitLite = {}): Request {
  const headers: Record<string, string> = { ...(init.headers ?? {}) };
  let body: string | undefined;
  if (init.body !== undefined) {
    headers['content-type'] = 'application/json';
    body = JSON.stringify(init.body);
  }
  return new Request(`http://gateway.test${route}`, { method, headers, body });
}

/** The caller the one authentication entry point makes of these credentials. */
export function resolveCaller(headers: Record<string, string>): MediaCaller {
  const request = apiRequest('GET', '/api/v1/capabilities', { headers });
  const authorization = authorizeMediaCaller(request);
  if (!authorization.ok) throw new Error('fixture: the credentials were refused');
  return authorization.caller;
}

/** Units the caller has spent today on a capability. */
export function quotaUsed(caller: MediaCaller, capabilityId: CapabilityId): number {
  return getQuotaView(caller, capabilityId, Date.now()).used;
}

/** The second argument Next hands a handler whose segment is `[id]`. */
export function idContext(id: string): { params: Promise<{ id: string }> } {
  return { params: Promise.resolve({ id }) };
}

/** The error body of a response: `{error:{message, code}}`. */
export interface ErrorBody {
  error: { message: string; code?: string; [extra: string]: unknown };
}

/** Parse a JSON error envelope. */
export async function readError(response: Response): Promise<ErrorBody['error']> {
  const body = await readJson<ErrorBody>(response);
  return body.error;
}

/** `{data}` of a success envelope. */
export async function readData<T = Record<string, unknown>>(response: Response): Promise<T> {
  const body = await readJson<{ data: T }>(response);
  return body.data;
}

/* ------------------------------------------------------------------ assets and logs */

export interface StoredAssetOptions {
  bytes?: Uint8Array;
  kind?: AssetKind;
  origin?: AssetOrigin;
  /** `null` user + a key id makes an unowned asset of a system-level key. */
  owner: { userId: string | null; apiKeyId: string | null; isAdmin?: boolean };
}

/** Store a real file and its row, the way the gateway would. */
export async function storeTestAsset(options: StoredAssetOptions): Promise<MediaAssetRow> {
  const kind = options.kind ?? 'image';
  const bytes = options.bytes ?? (kind === 'audio' ? SPEECH_AUDIO : pngOfLength(512, 11));
  const row = await storeAssetFromBytes(bytes, {
    owner: {
      userId: options.owner.userId,
      apiKeyId: options.owner.apiKeyId,
      isAdmin: options.owner.isAdmin === true,
    },
    origin: options.origin ?? 'generated',
    expectedKind: kind,
  });
  if (!row) throw new Error('fixture: the asset was not stored');
  return row;
}

/** The asset URL a client is given and may put in a reference field. */
export function assetUrlOf(row: Pick<MediaAssetRow, 'id'>): string {
  return `/api/v1/media/assets/${row.id}`;
}

/** One `request_logs` row, as far as the route tests look at it. */
export interface LogRow {
  protocol: string;
  path: string;
  status: number;
  error: string | null;
  capability: string | null;
  user_id: string | null;
  api_key_id: string | null;
}

/** Every request-log row, oldest first. */
export function readLogRows(): LogRow[] {
  return queryAll<LogRow>(
    `SELECT protocol, path, status, error, capability, user_id, api_key_id
       FROM request_logs ORDER BY created_at, id`,
  );
}
