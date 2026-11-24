import { execute, queryAll, queryOne } from '@/lib/db';
import { createAirport } from '@/lib/egress/airports/crud';
import { putProviderEgress } from '@/lib/egress/binding';
import { resetAccessStateForTests } from '@/lib/media/access';
import { setCapabilityDefaultLimit } from '@/lib/media/catalog';
import { quotaScopeOf } from '@/lib/media/quota';
import { createProvider } from '@/lib/media/providers/crud';
import type { NewProviderInput } from '@/lib/media/providers/crud';
import { CAPABILITY_IDS } from '@/lib/media/types';
import type {
  CapabilityId,
  CapabilityProviderRow,
  MediaCaller,
} from '@/lib/media/types';
import { ADMIN_CONTEXT, resetMediaPool } from '../pool-fixtures';
import {
  buildMp3,
  buildMp4,
  makeAssetsRoot,
  padTo,
  pngOfLength,
  resetMediaEnv,
  setMediaEnv,
} from '../assets/fixtures';

/**
 * Shared scaffolding of the gateway, job and live-test suites: an isolated asset root, an
 * offline stub for every upstream, and a few readers over the tables the assertions look at.
 * Not a test file itself, so vitest does not collect it.
 */

/** Upstream hosts: `.invalid` never resolves, so a leaked request could not succeed anyway. */
export const HOST = {
  primary: 'https://primary.example.invalid',
  secondary: 'https://secondary.example.invalid',
  tertiary: 'https://tertiary.example.invalid',
  canary: 'https://canary.invalid',
} as const;

/**
 * A public IP literal: the guard's DNS check resolves it without touching the network, so a
 * download from it exercises the real guard code path offline.
 */
export const CDN = 'https://93.184.216.34';

export const ARK_IMAGE_PATH = '/api/v3/images/generations';
export const ARK_TASKS_PATH = '/api/v3/contents/generations/tasks';
export const TTS_PATH = '/api/v3/tts/unidirectional';

/** The MEDIA_* variables the suites set; `closeWorld` removes every one of them. */
const SUITE_ENV_NAMES = [
  'MEDIA_ALLOW_PRIVATE_UPSTREAM',
  'MEDIA_JOBS',
  'MEDIA_MAX_INFLIGHT_PER_CALLER',
  'MEDIA_MAX_LIVE_JOBS_PER_CALLER',
  'MEDIA_MAX_PROVIDER_ATTEMPTS',
  'MEDIA_PROBE_THROTTLE_MS',
  'MEDIA_TTS_MAX_CHARS',
  'MEDIA_VIDEO_TIMEOUT_MINUTES',
];

export interface GatewayWorld {
  assetsRoot: string;
  dispose(): void;
}

/** A fresh database, six capability rows with unlimited quota, and an empty asset root. */
export function openWorld(): GatewayWorld {
  resetMediaPool();
  resetAccessStateForTests();
  const assets = makeAssetsRoot();
  setMediaEnv({ MEDIA_ASSETS_DIR: assets.root });
  for (const id of CAPABILITY_IDS) setCapabilityDefaultLimit(id, 0, 'test');
  return { assetsRoot: assets.root, dispose: assets.dispose };
}

export function closeWorld(world: GatewayWorld): void {
  resetMediaEnv();
  for (const name of SUITE_ENV_NAMES) delete process.env[name];
  resetAccessStateForTests();
  world.dispose();
}

/* ------------------------------------------------------------------ upstream stub */

export interface RecordedCall {
  url: string;
  /** Scheme and host, e.g. `https://primary.example.invalid`. */
  origin: string;
  path: string;
  search: string;
  method: string;
  /** Lower-cased header names. */
  headers: Record<string, string>;
  body: string | null;
  redirect: string | undefined;
}

export type StubHandler = (call: RecordedCall, init: RequestInit) => Response | Promise<Response>;

export interface StubUpstream {
  fetchImpl: typeof fetch;
  calls: RecordedCall[];
  callsTo(origin: string): RecordedCall[];
}

function urlOf(input: string | URL | Request): string {
  if (typeof input === 'string') return input;
  return input instanceof URL ? input.href : input.url;
}

function headersOf(init: RequestInit): Record<string, string> {
  const headers: Record<string, string> = {};
  new Headers(init.headers).forEach((value, name) => {
    headers[name.toLowerCase()] = value;
  });
  return headers;
}

/** A `fetch` that records every call and lets `handler` answer it. */
export function createStub(handler: StubHandler): StubUpstream {
  const calls: RecordedCall[] = [];
  const fetchImpl = (async (input: string | URL | Request, init: RequestInit = {}) => {
    const url = new URL(urlOf(input));
    const call: RecordedCall = {
      url: url.href,
      origin: url.origin,
      path: url.pathname,
      search: url.search,
      method: init.method ?? 'GET',
      headers: headersOf(init),
      body: typeof init.body === 'string' ? init.body : null,
      redirect: init.redirect,
    };
    calls.push(call);
    return handler(call, init);
  }) as typeof fetch;
  return { fetchImpl, calls, callsTo: (origin) => calls.filter((call) => call.origin === origin) };
}

export function jsonReply(
  body: unknown,
  status = 200,
  headers: Record<string, string> = {},
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', ...headers },
  });
}

export function textReply(
  text: string,
  status = 200,
  headers: Record<string, string> = {},
): Response {
  return new Response(text, { status, headers });
}

export function bytesReply(bytes: Uint8Array, contentType: string): Response {
  return new Response(new Uint8Array(bytes), {
    status: 200,
    headers: { 'content-type': contentType },
  });
}

/** A PNG whose content is unique per `salt`, so two downloads never share a file. */
export function pngReply(salt = 0, length = 256): Response {
  return bytesReply(pngOfLength(length, salt), 'image/png');
}

export function mp4Reply(salt = 0): Response {
  return bytesReply(padTo(buildMp4(), 512, salt), 'video/mp4');
}

/**
 * The answer of an upstream that sent its headers and then never a body byte: the stream
 * stays open until the request's own signal aborts it, exactly like a real socket would.
 */
export function stalledReply(signal: AbortSignal | null | undefined): Response {
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      if (signal?.aborted) {
        controller.error(signal.reason);
        return;
      }
      signal?.addEventListener('abort', () => controller.error(signal.reason), { once: true });
    },
  });
  return new Response(body, { status: 200 });
}

/**
 * An ARK image upstream plus the CDN that serves what it "generated". `reply` may answer the
 * n-th create call (0-based) itself, e.g. with an error; `null` means the normal answer.
 */
export function createImageStub(
  reply?: (index: number, call: RecordedCall, init: RequestInit) => Response | null,
): StubUpstream {
  let posts = 0;
  return createStub((call, init) => {
    if (call.path === ARK_IMAGE_PATH) {
      const index = posts;
      posts += 1;
      const generated = jsonReply({ data: [{ url: `${CDN}/out/${index}.png` }] });
      return reply?.(index, call, init) ?? generated;
    }
    return pngReply(Number(/\/out\/(\d+)\.png/.exec(call.path)?.[1] ?? 0));
  });
}

/** A rejection that mimics undici: `fetch failed` wrapping a `cause` that carries the code. */
export function networkError(code: string): Error {
  return new Error('fetch failed', { cause: Object.assign(new Error(code), { code }) });
}

/** Resolves once `release()` is called: holds a stub answer back to interleave two actors. */
export function createGate(): { wait: Promise<void>; release: () => void } {
  let release: () => void = () => undefined;
  const wait = new Promise<void>((resolve) => {
    release = resolve;
  });
  return { wait, release };
}

/* ------------------------------------------------------------------ providers */

export function createProviderAt(
  capabilityId: CapabilityId,
  preset: string,
  baseUrl: string,
  overrides: NewProviderInput = {},
): CapabilityProviderRow {
  return createProvider(
    { capabilityId, preset, name: `${preset} @ ${baseUrl}`, baseUrl, ...overrides },
    ADMIN_CONTEXT,
  );
}

export function imageProviderAt(baseUrl: string, overrides: NewProviderInput = {}) {
  return createProviderAt('ai_image', 'ark-seedream', baseUrl, overrides);
}

export function videoProviderAt(baseUrl: string, overrides: NewProviderInput = {}) {
  return createProviderAt('ai_video', 'ark-seedance', baseUrl, overrides);
}

export function speechProviderAt(baseUrl: string, overrides: NewProviderInput = {}) {
  return createProviderAt('tts', 'volcano-tts', baseUrl, overrides);
}

export function unsplashProviderAt(baseUrl: string, overrides: NewProviderInput = {}) {
  return createProviderAt('image_search', 'unsplash', baseUrl, overrides);
}

/** Bind a provider to an airport whose pool is empty; with fallback off nothing may leave. */
export function bindToEmptyAirport(providerId: string, allowDirectFallback: boolean): void {
  const airport = createAirport({
    name: `Empty ${providerId.slice(0, 8)}`,
    subscriptionUrl: 'https://sub.example.invalid/link?token=fake',
  });
  putProviderEgress(
    { kind: 'capability', id: providerId },
    { mode: 'airport', airportIds: [airport.id], allowDirectFallback },
  );
}

/* ------------------------------------------------------------------ readers */

export interface LogRow {
  protocol: string;
  path: string;
  model: string | null;
  upstream: string | null;
  status: number;
  latency_ms: number;
  input_tokens: number | null;
  output_tokens: number | null;
  api_key_id: string | null;
  error: string | null;
  stream: number;
  attempts: number | null;
  credential_id: string | null;
  credential_attempts: number | null;
  egress_node_name: string | null;
  egress_attempts: number | null;
  capability: string | null;
  capability_provider_id: string | null;
  job_id: string | null;
  asset_id: string | null;
  user_id: string | null;
  /** Quota units the call finally consumed; `null` on a row that is not metered. */
  capability_units: number | null;
  /** The operator sentence behind `error`; `null` on a successful row. */
  error_detail: string | null;
}

export function readLogRows(): LogRow[] {
  return queryAll<LogRow>('SELECT * FROM request_logs ORDER BY created_at ASC, rowid ASC');
}

export function countRows(table: string, where = '1 = 1'): number {
  const row = queryOne<{ total: number }>(`SELECT COUNT(*) AS total FROM ${table} WHERE ${where}`);
  return Number(row?.total ?? 0);
}

/** Units the caller's quota counter holds today for one capability. */
export function quotaUsed(caller: MediaCaller, capabilityId: CapabilityId): number {
  const scope = quotaScopeOf(caller);
  const row = queryOne<{ used_today: number }>(
    `SELECT used_today FROM capability_quotas
      WHERE scope_type = ? AND scope_id = ? AND capability_id = ?`,
    [scope.scopeType, scope.scopeId, capabilityId],
  );
  return Number(row?.used_today ?? 0);
}

export function healthOf(credentialId: string): {
  health: string;
  failures: number;
  error: string | null;
} {
  const row = queryOne<{ health: string; consecutive_failures: number; last_error: string | null }>(
    'SELECT health, consecutive_failures, last_error FROM capability_credentials WHERE id = ?',
    [credentialId],
  );
  if (!row) throw new Error(`fixture: credential ${credentialId} does not exist`);
  return { health: row.health, failures: Number(row.consecutive_failures), error: row.last_error };
}

export function setCredentialSecretColumn(credentialId: string, value: string): void {
  execute('UPDATE capability_credentials SET key_enc = ? WHERE id = ?', [value, credentialId]);
}

/** One MP3 frame stream the volcano TTS stub answers with. */
export function ttsFrameLine(code: number, audio?: Uint8Array, message?: string): string {
  const frame: Record<string, unknown> = { code };
  if (audio) frame.data = Buffer.from(audio).toString('base64');
  if (message !== undefined) frame.message = message;
  return JSON.stringify(frame);
}

export function ttsBody(...lines: string[]): string {
  return `${lines.join('\n')}\n`;
}

/** The bytes the TTS stub wraps in frames; a real ID3 header so the sniffer accepts them. */
export function speechAudio(): Uint8Array {
  return padTo(buildMp3(), 128, 3);
}
