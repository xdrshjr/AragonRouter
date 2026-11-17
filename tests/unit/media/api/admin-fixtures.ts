/**
 * Shared fixtures of the administration / member route tests. Not a test file (no `.test.`
 * in the name), so vitest does not collect it.
 *
 * The tests call the REAL route handlers with real `Request` objects against a real
 * in-memory database. The only thing replaced is the global `fetch`: every upstream is a
 * scripted answer, and every call it receives is recorded.
 */

import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { vi } from 'vitest';
import { insertAsset } from '@/lib/media/assets/repository';
import { insertJob } from '@/lib/media/jobs/repository';
import { createCapabilityCredential } from '@/lib/media/credentials/crud';
import { createProvider } from '@/lib/media/providers/crud';
import type { NewProviderInput } from '@/lib/media/providers/crud';
import type { MediaAssetRow, MediaJobRow } from '@/lib/media/types';
import { execute, queryOne } from '@/lib/db';
import {
  adminHeaders,
  bootstrapAdmin,
  createMemberUser,
  jsonRequest,
  memberHeaders,
  readJson,
} from '../../test-helpers';
import { ADMIN_CONTEXT, keyFor, resetMediaPool } from '../pool-fixtures';

export const BASE = 'http://localhost';
export const NOW = 1_700_000_000_000;

/* ------------------------------------------------------------------ upstream stub */

/** One request the scripted upstream received. */
export interface StubCall {
  url: string;
  host: string;
  pathname: string;
  method: string;
  headers: Record<string, string>;
  body: string | null;
}

export type StubAnswer = (call: StubCall) => Response | Promise<Response>;

/** A Pexels video search answer: enough for the search adapter to parse one item. */
export function pexelsPage(): Response {
  const video = {
    id: 1001,
    width: 1280,
    height: 720,
    url: 'https://www.pexels.com/video/1001/',
    image: 'https://images.pexels.com/videos/1001/p.jpg',
    duration: 8,
    user: { name: 'Bo', url: 'https://www.pexels.com/@bo' },
    video_files: [
      {
        id: 1,
        quality: 'hd',
        file_type: 'video/mp4',
        width: 1280,
        height: 720,
        link: 'https://videos.pexels.com/video-files/1001/1280x720.mp4',
      },
    ],
  };
  return new Response(JSON.stringify({ total_results: 30, next_page: null, videos: [video] }), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  });
}

/** The scripted upstream: whatever `answer` says, and a record of every call. */
export class ScriptedUpstream {
  readonly calls: StubCall[] = [];
  answer: StubAnswer = () => pexelsPage();

  readonly fetch = async (input: unknown, init?: RequestInit): Promise<Response> => {
    const url = input instanceof URL ? input.href : String(input);
    const parsed = new URL(url);
    const headers: Record<string, string> = {};
    new Headers(init?.headers).forEach((value, name) => {
      headers[name.toLowerCase()] = value;
    });
    const call: StubCall = {
      url,
      host: parsed.hostname,
      pathname: parsed.pathname,
      method: init?.method ?? 'GET',
      headers,
      body: typeof init?.body === 'string' ? init.body : null,
    };
    this.calls.push(call);
    return this.answer(call);
  };
}

export interface AdminApiWorld {
  upstream: ScriptedUpstream;
  assetsRoot: string;
  dispose: () => void;
}

const OWNED_ENV = ['MEDIA_ASSETS_DIR', 'MEDIA_PROBE_THROTTLE_MS'];

/**
 * Fresh database and asset directory, `fetch` replaced by a scripted upstream and the probe
 * throttle off (a test that wants the throttle sets it itself). Call it from `beforeEach`
 * and call `dispose()` from `afterEach`.
 */
export function beginAdminApiTest(env: Record<string, string> = {}): AdminApiWorld {
  resetMediaPool();
  const assetsRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'media-admin-api-'));
  const applied = { MEDIA_ASSETS_DIR: assetsRoot, MEDIA_PROBE_THROTTLE_MS: '0', ...env };
  for (const [name, value] of Object.entries(applied)) process.env[name] = value;
  const upstream = new ScriptedUpstream();
  vi.stubGlobal('fetch', upstream.fetch);
  return {
    upstream,
    assetsRoot,
    dispose: () => {
      vi.unstubAllGlobals();
      fs.rmSync(assetsRoot, { recursive: true, force: true });
      for (const name of [...OWNED_ENV, ...Object.keys(env)]) delete process.env[name];
    },
  };
}

/* ------------------------------------------------------------------ requests */

export type Role = 'admin' | 'member' | 'guest';

export interface CallOptions {
  role?: Role;
  body?: unknown;
  headers?: Record<string, string>;
}

/** Session headers of a role; a guest has none. */
export function headersOf(role: Role): Record<string, string> {
  if (role === 'admin') return adminHeaders();
  if (role === 'member') return memberHeaders();
  return {};
}

/** A request for `route` (path plus query) as `role`, JSON body when given. */
export function apiRequest(method: string, route: string, options: CallOptions = {}): Request {
  const headers = { ...headersOf(options.role ?? 'admin'), ...options.headers };
  return jsonRequest(`${BASE}${route}`, { method, body: options.body, headers });
}

/** Route context of a handler with dynamic segments. */
export function paramsOf<T extends Record<string, string>>(params: T): { params: Promise<T> } {
  return { params: Promise.resolve(params) };
}

export interface ErrorBody {
  error: { message: string; code?: string; actual?: number };
}

/** The `{error}` envelope of a failed response. */
export async function readError(response: Response): Promise<ErrorBody['error']> {
  return (await readJson<ErrorBody>(response)).error;
}

/** The `data` of a successful response. */
export async function readData<T = Record<string, unknown>>(response: Response): Promise<T> {
  return (await readJson<{ data: T }>(response)).data;
}

export function adminUserId(): string {
  return bootstrapAdmin().id;
}

export function memberUserId(username = 'member-1'): string {
  return createMemberUser(username).id;
}

/* ------------------------------------------------------------------ seeding */

/** The secret of the leak sweep: recognisable enough to grep for. */
export const LEAK_SECRET = 'sk-LEAKCANARY-0123456789abcdefABCDEF';

/** An image upstream on the Seedream preset with `count` credentials; returns their ids. */
export function seedImageUpstream(count = 1, overrides: NewProviderInput = {}) {
  const provider = createProvider(
    { capabilityId: 'ai_image', preset: 'ark-seedream', name: 'Seedream', ...overrides },
    ADMIN_CONTEXT,
  );
  const credentialIds = Array.from({ length: count }, (_, index) => {
    const report = createCapabilityCredential(
      provider.id,
      { key: keyFor(`seed-${index}`) },
      ADMIN_CONTEXT,
    );
    return report.credentialIds[0] as string;
  });
  return { provider, credentialIds };
}

/** A Pexels (`video_search`) upstream with one key: its probe and live sample are free. */
export function seedSearchUpstream(overrides: NewProviderInput = {}) {
  const provider = createProvider(
    { capabilityId: 'video_search', preset: 'pexels', name: 'Pexels', ...overrides },
    ADMIN_CONTEXT,
  );
  const report = createCapabilityCredential(provider.id, { key: keyFor('search') }, ADMIN_CONTEXT);
  return { provider, credentialId: report.credentialIds[0] as string };
}

/** A Seedance (`ai_video`) upstream with one key: the home of the jobs the tests seed. */
export function seedVideoUpstream(overrides: NewProviderInput = {}) {
  const provider = createProvider(
    { capabilityId: 'ai_video', preset: 'ark-seedance', name: 'Seedance', ...overrides },
    ADMIN_CONTEXT,
  );
  const report = createCapabilityCredential(provider.id, { key: keyFor('video') }, ADMIN_CONTEXT);
  return { provider, credentialId: report.credentialIds[0] as string };
}

export interface SeedJobOptions {
  providerId: string;
  credentialId: string;
  userId?: string | null;
  apiKeyId?: string | null;
  prompt?: string;
  status?: MediaJobRow['status'];
  now?: number;
}

/** A video job as the submit path writes it (queued), moved to `status` when asked. */
export function seedVideoJob(options: SeedJobOptions): string {
  const now = options.now ?? NOW;
  const id = insertJob({
    capabilityId: 'ai_video',
    providerId: options.providerId,
    credentialId: options.credentialId,
    userId: options.userId ?? null,
    apiKeyId: options.apiKeyId ?? null,
    upstreamTaskId: `task-${randomUUID()}`,
    model: 'doubao-seedance-test',
    paramsJson: JSON.stringify({
      prompt: options.prompt ?? 'a calm lake at sunrise',
      duration: 5,
      resolution: '720p',
      aspectRatio: '16:9',
      mode: 'text',
    }),
    deadlineAt: now + 3_600_000,
    now,
  });
  if (options.status && options.status !== 'queued') {
    execute('UPDATE media_jobs SET status = ?, finished_at = ? WHERE id = ?', [
      options.status,
      options.status === 'running' ? null : now,
      id,
    ]);
  }
  return id;
}

export interface SeedAssetOptions {
  userId?: string | null;
  ownerApiKeyId?: string | null;
  kind?: MediaAssetRow['kind'];
  bytes?: number;
  title?: string | null;
  origin?: MediaAssetRow['origin'];
  createdAt?: number;
  expiresAt?: number | null;
  deletedAt?: number | null;
}

/** A library row without a file behind it: listings, usage and soft deletes need no bytes. */
export function seedAsset(options: SeedAssetOptions = {}): MediaAssetRow {
  const id = randomUUID();
  const row: MediaAssetRow = {
    id,
    kind: options.kind ?? 'image',
    mime: 'image/png',
    bytes: options.bytes ?? 1000,
    sha256: id.replace(/-/g, '').padEnd(64, '0'),
    storage_path: `aa/bb/${id}.png`,
    width: 4,
    height: 3,
    duration_ms: null,
    title: options.title ?? null,
    origin: options.origin ?? 'generated',
    capability_id: 'ai_image',
    provider_id: null,
    job_id: null,
    user_id: options.userId ?? null,
    owner_api_key_id: options.ownerApiKeyId ?? null,
    attribution_json: null,
    expires_at: options.expiresAt ?? null,
    deleted_at: options.deletedAt ?? null,
    created_at: options.createdAt ?? NOW,
  };
  insertAsset(row);
  return row;
}

/** One stored column of a row, for assertions that the database (not the DTO) is right. */
export function readColumn<T>(sql: string, params: Array<string | number>): T | undefined {
  return queryOne<{ value: T }>(sql, params)?.value;
}
