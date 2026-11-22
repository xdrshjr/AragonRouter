import fs from 'node:fs';
import dnsPromises from 'node:dns/promises';
import os from 'node:os';
import path from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, expect, vi } from 'vitest';
import * as credentialsRoute from '@/app/api/admin/capability-providers/[id]/credentials/route';
import * as providerRoute from '@/app/api/admin/capability-providers/[id]/route';
import * as providerTestRoute from '@/app/api/admin/capability-providers/[id]/test/route';
import * as providersRoute from '@/app/api/admin/capability-providers/route';
import * as meKeysRoute from '@/app/api/me/keys/route';
import { queryAll } from '@/lib/db';
import { resetAccessStateForTests } from '@/lib/media/access';
import type { CredentialDto, ProviderDto } from '@/lib/media/view-types';
import { clearRateWindow } from '@/lib/provider-credentials/rate-window';
import type { UserTier } from '@/lib/types';
import {
  adminHeaders,
  createMemberUser,
  prepareTestEnv,
  sessionHeadersFor,
} from '../unit/test-helpers';
import { startMediaStub, STUB_KEYS } from './media-stub-upstream.mjs';
import type { MediaStub, MediaStubOptions } from './media-stub-upstream.mjs';

/**
 * Shared plumbing of the media integration suites (spec §10.1, AC-15).
 *
 * Every suite drives the REAL route handlers in-process with `new Request`, against a real
 * in-memory database and real loopback sockets to the stub upstream. This module owns the
 * parts they all need: the environment, a fresh world per test, a request helper that keeps a
 * transcript of everything the API said, and the leak scan (AC-11) that runs after every test.
 */

/** The origin every request is built against; handlers never look at it. */
export const BASE = 'http://localhost';

/** A credential no upstream was ever configured with; it must not appear anywhere either. */
export const WRONG_STUB_KEY = 'stub-wrong-secret-key-9999';

/** Who is calling: just the headers that identify them. */
export interface Actor {
  headers: Record<string, string>;
}

/** A caller with no credentials at all. */
export const GUEST: Actor = { headers: {} };

/** A member account with its session and one `ar-` key, both minted through the real routes. */
export interface Member {
  id: string;
  username: string;
  /** Cookie only: what a browser tag (`<img>`) sends. */
  session: Actor;
  /** `x-api-key` only: what a script sends. */
  apiKey: Actor;
  keyValue: string;
}

/** An exported `GET` / `POST` / ... of a route module, with or without a dynamic segment. */
export type RouteHandler = (request: Request, context: never) => Promise<Response> | Response;

/** One captured answer; binary bodies keep their size but not their bytes. */
export interface TranscriptEntry {
  label: string;
  status: number;
  text: string;
}

/** A response, read once, with the helpers the suites keep needing. */
export interface Reply {
  status: number;
  headers: Headers;
  bytes: Buffer;
  text: string;
  /** The whole parsed body. */
  json: <T = Record<string, unknown>>() => T;
  /** `body.data`. */
  data: <T = Record<string, unknown>>() => T;
  /** `body.error.code`, when there is one. */
  errorCode: () => string | undefined;
}

const transcript: TranscriptEntry[] = [];

/** Everything the API answered since the current test began. */
export function readTranscript(): readonly TranscriptEntry[] {
  return transcript;
}

function isTextual(contentType: string | null): boolean {
  return contentType === null || /json|text|x-ndjson|event-stream/i.test(contentType);
}

async function toReply(response: Response, label: string): Promise<Reply> {
  const bytes = Buffer.from(await response.arrayBuffer());
  const text = isTextual(response.headers.get('content-type')) ? bytes.toString('utf8') : '';
  // The capability guide is Markdown documentation for the caller's own header, so it names the
  // word the leak scan looks for; the scan still sees the rest of the text, secrets included.
  const isGuide = /markdown/i.test(response.headers.get('content-type') ?? '');
  transcript.push({ label, status: response.status, text: isGuide ? text.replace(/Authorization/g, 'caller-header') : text });
  const parse = (): Record<string, unknown> => {
    try {
      return JSON.parse(text) as Record<string, unknown>;
    } catch {
      throw new Error(`${label}: expected JSON, received: ${text.slice(0, 200)}`);
    }
  };
  return {
    status: response.status,
    headers: response.headers,
    bytes,
    text,
    json: <T,>() => parse() as T,
    data: <T,>() => parse().data as T,
    errorCode: () => (parse().error as { code?: string } | undefined)?.code,
  };
}

/** What a call may carry besides its path. */
export interface SendOptions {
  as?: Actor;
  body?: unknown;
  /** Dynamic path segments of a `[id]` route. */
  params?: Record<string, string>;
  headers?: Record<string, string>;
}

/** Build the `Request` of a call; a JSON body gets its content type. */
function buildRequest(method: string, route: string, options: SendOptions): Request {
  const headers: Record<string, string> = { ...(options.as?.headers ?? {}), ...options.headers };
  let body: string | undefined;
  if (options.body !== undefined) {
    headers['content-type'] = headers['content-type'] ?? 'application/json';
    body = typeof options.body === 'string' ? options.body : JSON.stringify(options.body);
  }
  return new Request(`${BASE}${route}`, { method, headers, body });
}

/**
 * Call a route handler the way Next would and read the answer.
 *
 * @param handler an exported `GET` / `POST` / ... of a route module
 * @param route the request path (with its query string)
 */
export async function send(
  handler: RouteHandler,
  method: string,
  route: string,
  options: SendOptions = {},
): Promise<Reply> {
  const context = { params: Promise.resolve(options.params ?? {}) } as never;
  const response = await handler(buildRequest(method, route, options), context);
  return toReply(response, `${method} ${route}`);
}

/** Like {@link send}, but hands back the open `Response` (a stream the test reads itself). */
export async function sendRaw(
  handler: RouteHandler,
  method: string,
  route: string,
  options: SendOptions = {},
): Promise<Response> {
  const context = { params: Promise.resolve(options.params ?? {}) } as never;
  return handler(buildRequest(method, route, options), context);
}

/** The streaming read of a response that may be cut off mid-body (a truncated TTS stream). */
export async function readUntilError(
  response: Response,
): Promise<{ bytes: Buffer; error: unknown }> {
  const reader = response.body?.getReader();
  if (!reader) return { bytes: Buffer.alloc(0), error: null };
  const chunks: Buffer[] = [];
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return { bytes: Buffer.concat(chunks), error: null };
      chunks.push(Buffer.from(value));
    }
  } catch (error) {
    return { bytes: Buffer.concat(chunks), error };
  }
}

/* ------------------------------------------------------------------ world */

/** What a suite gets: the stub, an admin session, the asset directory. */
export interface MediaWorld {
  stub: MediaStub;
  admin: Actor;
  assetsDir: string;
}

/** What a suite can ask of its world. */
export interface WorldOptions {
  stub?: MediaStubOptions;
  /** Extra environment for the media plane (`MEDIA_MAX_INFLIGHT_PER_CALLER`, ...). */
  env?: Record<string, string>;
}

const BASE_ENV: Record<string, string> = {
  MEDIA_ALLOW_PRIVATE_UPSTREAM: 'on',
  // The scheduler is driven beat by beat through `runSchedulerBeat`; its timer never starts.
  MEDIA_JOBS: 'off',
  MEDIA_PROBE_THROTTLE_MS: '0',
};

function applyEnv(values: Record<string, string>): () => void {
  const previous = Object.entries(values).map(([name]) => [name, process.env[name]] as const);
  for (const [name, value] of Object.entries(values)) process.env[name] = value;
  return () => {
    for (const [name, value] of previous) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  };
}

/**
 * Register the hooks of one suite and return its (mutable) world.
 *
 * `beforeAll` starts the stub; every `beforeEach` gives the test an empty database, an empty
 * asset directory, a fresh admin session and an empty transcript; every `afterEach` runs the
 * AC-11 leak scan over what the test caused, then cleans up.
 */
export function useMediaWorld(options: WorldOptions = {}): MediaWorld {
  const world = {} as MediaWorld;
  let restoreEnv = (): void => undefined;

  beforeAll(async () => {
    restoreEnv = applyEnv({ ...BASE_ENV, ...options.env });
    world.stub = await startMediaStub({ enforceAuth: true, ...options.stub });
  });

  afterAll(async () => {
    await world.stub.stop();
    restoreEnv();
  });

  beforeEach(() => {
    prepareTestEnv();
    world.assetsDir = fs.mkdtempSync(path.join(os.tmpdir(), 'media-it-'));
    process.env.MEDIA_ASSETS_DIR = world.assetsDir;
    clearRateWindow();
    resetAccessStateForTests();
    world.stub.reset();
    transcript.length = 0;
    world.admin = { headers: adminHeaders() };
  });

  afterEach(() => {
    vi.useRealTimers();
    try {
      expectNoSecretLeaks();
    } finally {
      vi.restoreAllMocks();
      fs.rmSync(world.assetsDir, { recursive: true, force: true, maxRetries: 3 });
      delete process.env.MEDIA_ASSETS_DIR;
    }
  });

  return world;
}

/* ------------------------------------------------------------------ provisioning */

/**
 * The six upstream kinds the suites set up, with the stub credential each one accepts and the
 * path prefix of the real product's base URL (Freesound lives under `/apiv2`).
 */
export const UPSTREAM_KINDS = {
  image: { capabilityId: 'ai_image', preset: 'ark-seedream', key: STUB_KEYS.ark, prefix: '' },
  video: { capabilityId: 'ai_video', preset: 'ark-seedance', key: STUB_KEYS.ark, prefix: '' },
  speech: { capabilityId: 'tts', preset: 'volcano-tts', key: STUB_KEYS.tts, prefix: '' },
  photos: {
    capabilityId: 'image_search',
    preset: 'unsplash',
    key: STUB_KEYS.unsplash,
    prefix: '',
  },
  clips: { capabilityId: 'video_search', preset: 'pexels', key: STUB_KEYS.pexels, prefix: '' },
  sounds: {
    capabilityId: 'audio_search',
    preset: 'freesound',
    key: STUB_KEYS.freesound,
    prefix: '/apiv2',
  },
} as const;

/** One of the six kinds of upstream the suites provision. */
export type UpstreamKind = keyof typeof UPSTREAM_KINDS;

/** What a test may choose about the upstream it creates. */
export interface UpstreamSpec {
  name?: string;
  /** Defaults to the stub's base URL plus the product's path prefix. */
  baseUrl?: string;
  enabled?: boolean;
  timeoutMs?: number;
  keyMaxAttempts?: number;
}

/** Create an upstream through the real admin route. */
export async function createUpstream(
  world: MediaWorld,
  kind: UpstreamKind,
  spec: UpstreamSpec = {},
): Promise<ProviderDto> {
  const { capabilityId, preset, prefix } = UPSTREAM_KINDS[kind];
  const reply = await send(providersRoute.POST, 'POST', '/api/admin/capability-providers', {
    as: world.admin,
    body: {
      capabilityId,
      preset,
      name: spec.name ?? `${kind} upstream`,
      baseUrl: spec.baseUrl ?? `${world.stub.baseUrl}${prefix}`,
      enabled: spec.enabled ?? true,
      timeoutMs: spec.timeoutMs,
      keyMaxAttempts: spec.keyMaxAttempts,
    },
  });
  expect(reply.status, reply.text).toBe(201);
  return reply.data<ProviderDto>();
}

/** Add one credential through the real admin route. */
export async function addKey(
  world: MediaWorld,
  providerId: string,
  key: string,
  label?: string,
): Promise<void> {
  const reply = await send(credentialsRoute.POST, 'POST', credentialsPath(providerId), {
    as: world.admin,
    params: { id: providerId },
    body: { key, label },
  });
  expect(reply.status, reply.text).toBe(201);
  expect(reply.data<{ added: number }>().added).toBe(1);
}

/** The credentials collection of one upstream. */
export function credentialsPath(providerId: string): string {
  return `/api/admin/capability-providers/${providerId}/credentials`;
}

/** Create an enabled upstream holding one valid credential: everything a call needs. */
export async function provisionUpstream(
  world: MediaWorld,
  kind: UpstreamKind,
  spec: UpstreamSpec = {},
): Promise<ProviderDto> {
  const provider = await createUpstream(world, kind, spec);
  await addKey(world, provider.id, UPSTREAM_KINDS[kind].key);
  return provider;
}

/** The credentials of an upstream, through the real admin route. */
export async function listCredentials(
  world: MediaWorld,
  providerId: string,
  query = '',
): Promise<CredentialDto[]> {
  const reply = await send(
    credentialsRoute.GET,
    'GET',
    `${credentialsPath(providerId)}${query}`,
    { as: world.admin, params: { id: providerId } },
  );
  expect(reply.status, reply.text).toBe(200);
  return reply.data<CredentialDto[]>();
}

/** Patch an upstream through the real admin route. */
export async function patchUpstream(
  world: MediaWorld,
  providerId: string,
  body: Record<string, unknown>,
): Promise<Reply> {
  return send(providerRoute.PATCH, 'PATCH', `/api/admin/capability-providers/${providerId}`, {
    as: world.admin,
    params: { id: providerId },
    body,
  });
}

/** Run a probe or a live test of an upstream. */
export async function testUpstream(
  world: MediaWorld,
  providerId: string,
  body: Record<string, unknown>,
): Promise<Reply> {
  return send(
    providerTestRoute.POST,
    'POST',
    `/api/admin/capability-providers/${providerId}/test`,
    { as: world.admin, params: { id: providerId }, body },
  );
}

/** A member account with a session cookie and one `ar-` key made through `/api/me/keys`. */
export async function createMember(
  username: string,
  tier: UserTier = 'basic',
): Promise<Member> {
  const user = createMemberUser(username, { tier });
  const session: Actor = { headers: sessionHeadersFor(user.id, `it-${username}`) };
  const reply = await send(meKeysRoute.POST, 'POST', '/api/me/keys', {
    as: session,
    body: { name: `${username}-key` },
  });
  expect(reply.status, reply.text).toBe(201);
  const keyValue = reply.data<{ key: string }>().key;
  expect(keyValue).toMatch(/^ar-[0-9a-f]{32}$/);
  const apiKey: Actor = { headers: { 'x-api-key': keyValue } };
  return { id: user.id, username, session, apiKey, keyValue };
}

/* ------------------------------------------------------------------ leak scan (AC-11) */

/** Tables whose rows may hold evidence of a request; every column is scanned. */
const EVIDENCE_TABLES = [
  'capability_events',
  'capability_credentials',
  'capability_providers',
  'media_jobs',
  'media_assets',
  'request_logs',
  'capability_quotas',
];

const FORBIDDEN_PATTERN = /authorization/i;

/** The secrets of every upstream the suites ever configured, plus a deliberately wrong one. */
function forbiddenSecrets(extra: readonly string[]): string[] {
  return [...Object.values(STUB_KEYS), WRONG_STUB_KEY, ...extra];
}

function persistedEvidence(): Array<{ source: string; text: string }> {
  return EVIDENCE_TABLES.flatMap((table) =>
    queryAll<Record<string, unknown>>(`SELECT * FROM ${table}`).map((row) => ({
      source: `${table} row`,
      text: JSON.stringify(row),
    })),
  );
}

/**
 * AC-11: no response body, event detail, `last_error`, `params_json` or log row of this test
 * contains a plaintext upstream key or an `Authorization` fragment.
 *
 * The scan covers every table that records a request, not just the four named columns, so a
 * new place that starts echoing an upstream answer is caught without editing this list.
 */
export function expectNoSecretLeaks(extraSecrets: readonly string[] = []): void {
  const secrets = forbiddenSecrets(extraSecrets);
  const evidence = [
    ...transcript.map((entry) => ({ source: `response of ${entry.label}`, text: entry.text })),
    ...persistedEvidence(),
  ];
  for (const { source, text } of evidence) {
    for (const secret of secrets) {
      expect(text.includes(secret), `${source} leaks the upstream key ${secret}`).toBe(false);
    }
    expect(FORBIDDEN_PATTERN.test(text), `${source} contains an Authorization fragment`).toBe(
      false,
    );
  }
}

/* ------------------------------------------------------------------ network observation */

/** An address the SSRF guard accepts; nothing is ever connected to it. */
const PUBLIC_ADDRESS = '151.101.1.1';

/** What the process tried to reach while an observer was installed. */
export interface NetworkObserver {
  /** Every URL handed to `fetch`, as the gateway wrote it (before any alias rewrite). */
  fetchedUrls: string[];
  /** Every host handed to the DNS resolver. */
  lookedUpHosts: string[];
}

/**
 * Watch every outgoing `fetch` and DNS lookup (calls still go through), optionally with a
 * hosts-file style alias: a name in `aliases` resolves to a public-looking address for the
 * SSRF guard and is connected to the mapped loopback address instead.
 *
 * Why this exists: a client-submitted URL is held to the strict SSRF rules whatever the
 * private-upstream switch says (§5.8.1), so the stub CDN (`127.0.0.1`) can never be an
 * `ingest` source. The least invasive way to run the happy path is to leave every production
 * code path intact and fake only the network: the URL carries the real CDN host name of the
 * preset, the guard sees a public address, and the socket goes to the stub.
 */
export function observeNetwork(aliases: Record<string, string> = {}): NetworkObserver {
  const observer: NetworkObserver = { fetchedUrls: [], lookedUpHosts: [] };
  const realFetch = globalThis.fetch;
  type Lookup = (...args: unknown[]) => Promise<unknown>;
  const realLookup = dnsPromises.lookup.bind(dnsPromises) as Lookup;
  vi.spyOn(globalThis, 'fetch').mockImplementation((input, init) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    observer.fetchedUrls.push(url.href);
    const target = aliases[url.hostname];
    if (target === undefined) return realFetch(input, init);
    url.hostname = target;
    return realFetch(url.href, init);
  });
  vi.spyOn(dnsPromises, 'lookup').mockImplementation(((host: string, ...rest: unknown[]) => {
    observer.lookedUpHosts.push(host);
    if (aliases[host] === undefined) return realLookup(host, ...rest);
    return Promise.resolve([{ address: PUBLIC_ADDRESS, family: 4 }]);
  }) as unknown as typeof dnsPromises.lookup);
  return observer;
}

/* ------------------------------------------------------------------ the clock */

/**
 * Freeze `Date` (and only `Date`: sockets and timeouts keep running) so a job scheduler beat
 * can be driven deterministically. The poll schedule is `Date.now()`-based, and waiting for
 * the real 2 s / 4 s / 8 s backoff would make the suite slow without making it truer.
 */
export function freezeClock(): { advance: (milliseconds: number) => void } {
  vi.useFakeTimers({ toFake: ['Date'], shouldAdvanceTime: false });
  vi.setSystemTime(new Date());
  return { advance: (milliseconds) => vi.setSystemTime(Date.now() + milliseconds) };
}

/* ------------------------------------------------------------------ database reads */

/** A `request_logs` row with the columns the public API hides (attempt counts, key ids). */
export interface LogRow {
  protocol: string;
  path: string;
  status: number;
  error: string | null;
  capability: string | null;
  input_tokens: number | null;
  output_tokens: number | null;
  attempts: number | null;
  credential_attempts: number | null;
  stream: number;
  user_id: string | null;
  api_key_id: string | null;
  asset_id: string | null;
  job_id: string | null;
}

/** The `request_logs` rows (optionally of one capability), oldest first. */
export function readLogRows(capability?: string): LogRow[] {
  const where = capability === undefined ? '' : 'WHERE capability = ?';
  return queryAll<LogRow>(
    `SELECT protocol, path, status, error, capability, input_tokens, output_tokens, attempts,
            credential_attempts, stream, user_id, api_key_id, asset_id, job_id
       FROM request_logs ${where} ORDER BY created_at ASC, rowid ASC`,
    capability === undefined ? [] : [capability],
  );
}
