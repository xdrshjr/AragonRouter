/**
 * AC-26: the boundary between the console and the gateway.
 *
 *  1. Static: the capability console never imports `@/lib/**`, owns the only HTTP calls of the
 *     media plane through the shared transport, keeps its copy in the dictionary and its files
 *     inside the project's size limits.
 *  2. Contract parity (lesson L-2): every admin endpoint is called through the console's own
 *     typed client against the REAL route handlers on a seeded in-memory database, and each
 *     normalised answer must equal the handler's raw JSON field by field. A field renamed,
 *     dropped or added on one side only fails here instead of blanking `/console/capabilities`.
 */

import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ApiError,
  addCapabilityCredentials,
  bulkCapabilityCredentials,
  cancelCapabilityJob,
  createCapabilityProvider,
  deleteAdminMediaAsset,
  deleteCapabilityCredential,
  deleteCapabilityProvider,
  deleteCapabilityQuota,
  getCapabilityGrants,
  getCapabilityProvider,
  getCapabilityProviderEgress,
  listAdminMediaAssets,
  listCapabilities,
  listCapabilityCredentials,
  listCapabilityEvents,
  listCapabilityJobs,
  listCapabilityPresets,
  listCapabilityProviders,
  listCapabilityQuotas,
  listCapabilityActivity,
  liveTestCapabilityProvider,
  probeCapabilityProvider,
  purgeAdminMediaAssets,
  putCapabilityGrants,
  putCapabilityProviderEgress,
  putCapabilityQuota,
  testCapabilityCredential,
  updateCapability,
  updateCapabilityCredential,
  updateCapabilityProvider,
} from '@/components/console/api';
import { describeReadiness } from '@/components/console/capabilities/capability-state';
import { buildClearFailedRequest } from '@/components/console/capabilities/credential-form';
import { execute, queryAll } from '@/lib/db';
import { insertJob } from '@/lib/media/jobs/repository';
import { insertAsset } from '@/lib/media/assets/repository';
import { getUserById } from '@/lib/users';
import { selectCapabilityCredentialOrder } from '@/lib/media/credentials/selection';
import { computeReadiness } from '@/lib/media/readiness';
import type { MediaAssetRow } from '@/lib/media/types';
import { installCapabilityHarness, type CapabilityHarness } from './support/capability-harness';

const REPO = fileURLToPath(new URL('../../../', import.meta.url));
const SRC = join(REPO, 'src');

function walk(dir: string, found: string[] = []): string[] {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) walk(full, found);
    else if (/\.tsx?$/.test(entry)) found.push(full);
  }
  return found;
}

const CONSOLE_FILES = [
  ...walk(join(SRC, 'components', 'console', 'capabilities')),
  ...walk(join(SRC, 'app', 'console', 'capabilities')),
  join(SRC, 'components', 'console', 'capability-types.ts'),
  ...readdirSync(join(SRC, 'components', 'console', 'api'))
    .filter((name) => name.startsWith('capability'))
    .map((name) => join(SRC, 'components', 'console', 'api', name)),
];

const sourceOf = (file: string): string => readFileSync(file, 'utf8');
const label = (file: string): string => relative(SRC, file).split(sep).join('/');

describe('the console does not reach into the gateway', () => {
  it('never imports src/lib from a capability component, page or client file', () => {
    const offenders = CONSOLE_FILES.filter((file) =>
      /from\s+['"](@\/lib|\.\.\/.*\blib\b|src\/lib)/.test(sourceOf(file)),
    ).map(label);
    expect(offenders).toEqual([]);
    expect(CONSOLE_FILES.length).toBeGreaterThan(50);
  });

  it('makes no HTTP call of its own: every request goes through the shared transport', () => {
    const offenders = CONSOLE_FILES.filter((file) => /\bfetch\(/.test(sourceOf(file))).map(label);
    expect(offenders).toEqual([]);
    const media = sourceOf(join(SRC, 'components/console/api/capability.ts'));
    expect(media).toContain("from './transport'");
  });

  it('reaches the api directory only through its barrel (no deep import into a scope file)', () => {
    const offenders = CONSOLE_FILES.filter(
      (file) => !file.includes(`${sep}api${sep}`),
    )
      .filter((file) => /from\s+['"]@\/components\/console\/api\/[A-Za-z-]+['"]/.test(sourceOf(file)))
      .map(label);
    expect(offenders).toEqual([]);
  });

  it('keeps all copy in the dictionary: no Han character, no locale-dependent call', () => {
    const offenders = CONSOLE_FILES.filter(
      (file) => /[一-鿿]/.test(sourceOf(file)) || /\.toLocale(String|DateString|TimeString)\(/.test(sourceOf(file)),
    ).map(label);
    expect(offenders).toEqual([]);
  });

  it('stays inside the size limits: 1000 lines a file, 400 for a file of the api directory', () => {
    const lines = (file: string): number => sourceOf(file).split('\n').length;
    expect(CONSOLE_FILES.filter((file) => lines(file) > 1000).map(label)).toEqual([]);
    const apiFiles = CONSOLE_FILES.filter((file) => file.includes(`${sep}api${sep}`));
    expect(apiFiles.length).toBeGreaterThanOrEqual(6);
    expect(apiFiles.filter((file) => lines(file) > 400).map(label)).toEqual([]);
  });

  it('keeps every line within 100 columns', () => {
    const offenders = CONSOLE_FILES.flatMap((file) =>
      sourceOf(file)
        .split('\n')
        .map((line, index) => ({ file, line: index + 1, width: line.replace(/\r$/, '').length }))
        .filter((entry) => entry.width > 100)
        .map((entry) => `${label(entry.file)}:${entry.line} (${entry.width})`),
    );
    expect(offenders).toEqual([]);
  });
});

/* ------------------------------------------------------------------ contract parity */

let harness: CapabilityHarness;

beforeEach(() => {
  harness = installCapabilityHarness();
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

/** The raw `data` of a handler answer. */
async function rawData(method: string, path: string, body?: unknown): Promise<unknown> {
  const answer = await harness.raw(method, path, body);
  expect(answer.status, `${method} ${path}`).toBeLessThan(300);
  return (answer.json as { data: unknown }).data;
}

/** Create an upstream through the client and return it with its raw twin. */
async function seedProvider(
  preset: string,
  capabilityId: Parameters<typeof createCapabilityProvider>[0]['capabilityId'],
  name: string,
) {
  return createCapabilityProvider({ capabilityId, preset, name, enabled: true });
}

const KEYS = ['sk-contract-key-0001', 'sk-contract-key-0002', 'sk-contract-key-0003'];

async function seedPool(providerId: string): Promise<string[]> {
  await addCapabilityCredentials(providerId, { keys: KEYS.join('\n'), labelPrefix: 'Seed' });
  const page = await listCapabilityCredentials(providerId);
  return page.data.map((row) => row.id);
}

function denyEveryKey(): void {
  harness.setUpstream(
    () =>
      new Response(JSON.stringify({ error: { message: 'invalid api key' } }), {
        status: 401,
        headers: { 'content-type': 'application/json' },
      }),
  );
}

describe('contract parity: capabilities, presets and grants', () => {
  it('reads the six-row matrix exactly as the handler sends it', async () => {
    const rows = await listCapabilities();
    expect(rows).toHaveLength(6);
    expect(rows).toEqual(await rawData('GET', '/capabilities'));
    for (const row of rows) {
      expect(Object.keys(row.readiness.counts).sort()).toEqual(
        [
          'awaitingRecheck',
          'cooling',
          'credentials',
          'downCooling',
          'enabledProviders',
          'healthy',
          'providers',
          'serviceable',
        ],
      );
    }
  });

  it('switches a capability and changes its default limit, answering with the stored row', async () => {
    const off = await updateCapability('ai_image', { enabled: false });
    expect(off.enabled).toBe(false);
    expect(off.readiness.state).toBe('off');
    expect(off).toEqual(
      ((await rawData('GET', '/capabilities')) as Array<{ id: string }>).find((row) => row.id === 'ai_image'),
    );
    const limited = await updateCapability('ai_image', { defaultDailyLimit: 7 });
    expect(limited.defaultDailyLimit).toBe(7);
  });

  it('reads and writes the tier grants, naming all three tiers', async () => {
    const before = await getCapabilityGrants('tts');
    expect(before).toEqual(await rawData('GET', '/capabilities/tts/grants'));
    expect(before).toEqual({ basic: true, standard: true, premium: true });
    const after = await putCapabilityGrants('tts', { premium: false });
    expect(after).toEqual({ basic: true, standard: true, premium: false });
    expect(((await listCapabilities()).find((row) => row.id === 'tts'))?.grants).toEqual(after);
  });

  it('lists the presets with the fields each one declares, including requiredWhen', async () => {
    const presets = await listCapabilityPresets();
    expect(presets).toEqual(await rawData('GET', '/capability-presets'));
    expect(presets.map((preset) => preset.id).sort()).toEqual(
      ['ark-seedance', 'ark-seedream', 'freesound', 'pexels', 'unsplash', 'volcano-tts'],
    );
    const tts = presets.find((preset) => preset.id === 'volcano-tts');
    expect(tts?.params[0]?.name).toBe('resourceId');
    expect(tts?.params[0]?.choices).toHaveLength(3);
    const video = presets.find((preset) => preset.id === 'ark-seedance');
    const custom = video?.params.find((field) => field.name === 'customModel');
    expect(custom?.requiredWhen).toEqual({ field: 'defaultModel', equals: 'custom' });
  });
});

describe('contract parity: upstreams', () => {
  it('creates, lists, reads, edits and re-orders an upstream', async () => {
    const created = await seedProvider('ark-seedream', 'ai_image', 'Seedream main');
    expect(created.capabilityId).toBe('ai_image');
    expect(created.pool.total).toBe(0);
    const second = await seedProvider('ark-seedream', 'ai_image', 'Seedream backup');

    const list = await listCapabilityProviders();
    expect(list).toEqual(await rawData('GET', '/capability-providers'));
    expect(list.map((row) => row.name).sort()).toEqual(['Seedream backup', 'Seedream main']);
    expect(await listCapabilityProviders('ai_image')).toHaveLength(2);
    expect(await listCapabilityProviders('tts')).toHaveLength(0);

    expect(await getCapabilityProvider(created.id)).toEqual(
      await rawData('GET', `/capability-providers/${created.id}`),
    );

    const renamed = await updateCapabilityProvider(created.id, { name: 'Seedream renamed', timeoutMs: 60_000 });
    expect(renamed.name).toBe('Seedream renamed');
    expect(renamed.timeoutMs).toBe(60_000);

    const moved = await updateCapabilityProvider(second.id, { position: 0 });
    expect(moved.position).toBe(0);
    const order = (await listCapabilityProviders('ai_image')).sort((a, b) => a.position - b.position);
    expect(order[0]?.id).toBe(second.id);
  });

  it('refuses a bad upstream with a coded error the console maps to a sentence', async () => {
    const failure = await createCapabilityProvider({
      capabilityId: 'tts',
      preset: 'pexels',
      name: 'Wrong preset',
    }).catch((cause: unknown) => cause);
    expect(failure).toBeInstanceOf(ApiError);
    expect((failure as ApiError).status).toBe(400);
    expect((failure as ApiError).code).toBe('invalid_request');
  });

  it('deletes an upstream with its credentials (204)', async () => {
    const created = await seedProvider('pexels', 'video_search', 'Pexels');
    await seedPool(created.id);
    await deleteCapabilityProvider(created.id);
    expect(await listCapabilityProviders()).toEqual([]);
    await expect(getCapabilityProvider(created.id)).rejects.toMatchObject({ status: 404, code: 'not_found' });
  });

  it('reads and writes the egress binding in the text-provider shape', async () => {
    const created = await seedProvider('pexels', 'video_search', 'Pexels');
    const binding = await getCapabilityProviderEgress(created.id);
    expect(binding).toEqual({
      ...((await rawData('GET', `/capability-providers/${created.id}/egress`)) as object),
    });
    expect(binding.providerId).toBe(created.id);
    expect(binding.mode).toBe('direct');
    const saved = await putCapabilityProviderEgress(created.id, { mode: 'direct' });
    expect(saved.mode).toBe('direct');
    expect((await listCapabilityProviders())[0]?.egress.mode).toBe('direct');
  });
});

describe('contract parity: the credential pool', () => {
  it('adds a pasted list and counts added / duplicates / invalid with per-line reasons', async () => {
    const provider = await seedProvider('ark-seedream', 'ai_image', 'Seedream');
    const result = await addCapabilityCredentials(provider.id, {
      keys: [KEYS[0], KEYS[1], 'bad', KEYS[0], '# comment'].join('\n'),
      labelPrefix: 'Seed',
    });
    expect(result.added).toBe(2);
    expect(result.duplicates).toBe(1);
    expect(result.invalid).toHaveLength(1);
    expect(result.invalid[0]?.line).toBe(3);
    expect(result.invalid[0]?.reason.length).toBeGreaterThan(0);
    expect(result.invalidTotal).toBe(1);
    const raw = (await rawData('POST', `/capability-providers/${provider.id}/credentials`, {
      keys: KEYS[2],
    })) as Record<string, unknown>;
    expect(Object.keys(raw).sort()).toEqual(['added', 'duplicates', 'invalid', 'invalidTotal']);
  });

  it('lists the pool with its counters and never returns a secret', async () => {
    const provider = await seedProvider('ark-seedream', 'ai_image', 'Seedream');
    await seedPool(provider.id);
    const page = await listCapabilityCredentials(provider.id);
    const answer = (await harness.raw('GET', `/capability-providers/${provider.id}/credentials`)).json as {
      data: unknown;
      total: number;
      summary: unknown;
    };
    expect(page.data).toEqual(answer.data);
    expect(page.total).toBe(answer.total);
    expect(page.summary).toEqual(answer.summary);
    expect(page.summary.total).toBe(3);
    expect(page.data.every((row) => /^\*+.{4}$/.test(row.keyHint) || row.keyHint.length <= 12)).toBe(true);
    expect(JSON.stringify(page)).not.toContain('contract-key');
    const filtered = await listCapabilityCredentials(provider.id, { status: 'available', q: 'Seed' });
    expect(filtered.data.length).toBe(3);
    expect((await listCapabilityCredentials(provider.id, { status: 'failed' })).data).toEqual([]);
  });

  it('refreshes the row from the answer of a test (lesson L-14) and reports the outcome', async () => {
    const provider = await seedProvider('ark-seedream', 'ai_image', 'Seedream');
    const ids = await seedPool(provider.id);
    const first = ids[0];
    denyEveryKey();
    const answer = await testCapabilityCredential(provider.id, first as string);
    expect(answer.result.outcome).toBe('invalid_credentials');
    expect(answer.result.httpStatus).toBe(401);
    // The response itself carries the refreshed row: no second request is needed to see it.
    expect(answer.credential.id).toBe(first);
    expect(answer.credential.state).toBe('invalid');
    expect(answer.credential.lastCheckOutcome).toBe('invalid_credentials');
    expect(answer.credential.lastCheckedAt).not.toBeNull();
    const stored = (await listCapabilityCredentials(provider.id)).data.find((row) => row.id === first);
    expect(stored).toEqual(answer.credential);
    // Another key's raw answer has exactly the fields the client reads, and no others.
    const rawAnswer = (await rawData(
      'POST',
      `/capability-providers/${provider.id}/credentials/${ids[1]}/test`,
    )) as { result: Record<string, unknown>; credential: Record<string, unknown> };
    expect(Object.keys(rawAnswer).sort()).toEqual(['credential', 'result']);
    expect(Object.keys(rawAnswer.result).sort()).toEqual(Object.keys(answer.result).sort());
    expect(Object.keys(rawAnswer.credential).sort()).toEqual(Object.keys(answer.credential).sort());
  });

  it('probes an upstream and keeps the verdict on it (it feeds the readiness)', async () => {
    const provider = await seedProvider('ark-seedream', 'ai_image', 'Seedream');
    await seedPool(provider.id);
    denyEveryKey();
    const result = await probeCapabilityProvider(provider.id);
    expect(result.outcome).toBe('invalid_credentials');
    const stored = await getCapabilityProvider(provider.id);
    expect(stored.lastTest?.outcome).toBe('invalid_credentials');
    expect(Object.keys(stored.lastTest ?? {}).sort()).toEqual(['at', 'latencyMs', 'outcome', 'reason']);
    const keys = (await listCapabilityCredentials(provider.id)).data;
    const raw = (await rawData('POST', `/capability-providers/${provider.id}/test`, {
      mode: 'probe',
      credentialId: keys[1]?.id,
    })) as Record<string, unknown>;
    expect(Object.keys(raw).sort()).toEqual(Object.keys(result).sort());
  });

  it('runs a live test and returns a failed sample as a result, and demands a billing confirmation', async () => {
    const provider = await seedProvider('ark-seedream', 'ai_image', 'Seedream');
    await seedPool(provider.id);
    await expect(liveTestCapabilityProvider(provider.id, {})).rejects.toMatchObject({
      status: 400,
      code: 'confirm_required',
    });
    denyEveryKey();
    const result = await liveTestCapabilityProvider(provider.id, { confirmBilled: true });
    expect(result.ok).toBe(false);
    expect(result.credentialLabel.length).toBeGreaterThan(0);
    const raw = (await rawData('POST', `/capability-providers/${provider.id}/test`, {
      mode: 'live',
      confirmBilled: true,
    })) as Record<string, unknown>;
    expect(Object.keys(raw).sort()).toEqual(Object.keys(result).sort());
  });

  it('edits and deletes a credential; deleting is immediate', async () => {
    const provider = await seedProvider('pexels', 'video_search', 'Pexels');
    const [first, second] = await seedPool(provider.id);
    const edited = await updateCapabilityCredential(provider.id, first as string, {
      label: 'Renamed',
      note: 'kept for the team',
      rpmLimit: 60,
      enabled: false,
    });
    expect(edited.label).toBe('Renamed');
    expect(edited.note).toBe('kept for the team');
    expect(edited.rpmLimit).toBe(60);
    expect(edited.state).toBe('disabled');
    await deleteCapabilityCredential(provider.id, second as string);
    expect((await listCapabilityCredentials(provider.id)).data.map((row) => row.id)).not.toContain(second);
  });
});

describe('contract parity: bulk actions and "clear failed"', () => {
  it('counts what a bulk action changed and skipped', async () => {
    const provider = await seedProvider('pexels', 'video_search', 'Pexels');
    const ids = await seedPool(provider.id);
    const disabled = await bulkCapabilityCredentials(provider.id, { action: 'disable', ids });
    expect(disabled).toEqual({ affected: 3, skipped: 0 });
    const again = await bulkCapabilityCredentials(provider.id, { action: 'disable', ids });
    expect(again).toEqual({ affected: 0, skipped: 3 });
  });

  it('deletes the failed keys by scope with the confirmed count, and only them', async () => {
    const provider = await seedProvider('ark-seedream', 'ai_image', 'Seedream');
    const ids = await seedPool(provider.id);
    denyEveryKey();
    await testCapabilityCredential(provider.id, ids[0] as string);
    await testCapabilityCredential(provider.id, ids[1] as string);
    const summary = (await listCapabilityCredentials(provider.id)).summary;
    expect(summary.failed).toBe(2);

    const result = await bulkCapabilityCredentials(provider.id, buildClearFailedRequest(summary.failed));
    expect(result.affected).toBe(2);
    const left = await listCapabilityCredentials(provider.id);
    expect(left.data.map((row) => row.id)).toEqual([ids[2]]);
    expect(harness.calls.at(-2)?.body).toEqual({
      action: 'delete',
      scope: { status: 'failed' },
      expectedCount: 2,
    });
  });

  it('refuses a stale count with scope_changed and the real number, deleting nothing', async () => {
    const provider = await seedProvider('ark-seedream', 'ai_image', 'Seedream');
    const ids = await seedPool(provider.id);
    denyEveryKey();
    await testCapabilityCredential(provider.id, ids[0] as string);
    const failure = await bulkCapabilityCredentials(provider.id, buildClearFailedRequest(5)).catch(
      (cause: unknown) => cause,
    );
    expect(failure).toBeInstanceOf(ApiError);
    expect((failure as ApiError).status).toBe(409);
    expect((failure as ApiError).code).toBe('scope_changed');
    expect((failure as ApiError).actual).toBe(1);
    expect((await listCapabilityCredentials(provider.id)).data).toHaveLength(3);
  });
});

describe('contract parity: readiness across the cooldown boundary (RV-2)', () => {
  function markEveryKey(providerId: string, cooldownUntil: number): void {
    execute(
      `UPDATE capability_credentials
          SET health = 'invalid', consecutive_failures = 3, cooldown_until = ?
        WHERE provider_id = ?`,
      [cooldownUntil, providerId],
    );
  }

  it('is down while every key is still cooling, degraded "awaiting re-check" the moment it ends', async () => {
    const provider = await seedProvider('ark-seedream', 'ai_image', 'Seedream');
    await seedPool(provider.id);
    const now = Date.now();

    markEveryKey(provider.id, now + 60_000);
    const cooling = (await listCapabilities()).find((row) => row.id === 'ai_image');
    expect(cooling?.readiness.state).toBe('down');
    expect(describeReadiness(cooling!.readiness).isAwaitingRecheck).toBe(false);

    markEveryKey(provider.id, now - 1);
    const served = (await listCapabilities()).find((row) => row.id === 'ai_image');
    expect(served?.readiness.state).toBe('degraded');
    expect(served?.readiness.reason).toBe('awaiting_recheck');
    expect(describeReadiness(served!.readiness).isAwaitingRecheck).toBe(true);

    // The boundary is exact: a cooldown ending at T is still cooling at T - 1 and over at T.
    const boundary = now + 60_000;
    markEveryKey(provider.id, boundary);
    expect(computeReadiness('ai_image', boundary - 1).state).toBe('down');
    expect(computeReadiness('ai_image', boundary).state).toBe('degraded');
    expect(computeReadiness('ai_image', boundary).reason).toBe('awaiting_recheck');
  });

  it('really lets the next request observe an awaiting-recheck key (the pool still serves it)', async () => {
    const provider = await seedProvider('ark-seedream', 'ai_image', 'Seedream');
    await seedPool(provider.id);
    markEveryKey(provider.id, Date.now() - 1);
    const order = selectCapabilityCredentialOrder(provider.id, Date.now());
    expect(order.length).toBe(3);
  });
});

describe('contract parity: events, jobs, quotas and assets', () => {
  it('lists the timeline of an upstream', async () => {
    const provider = await seedProvider('pexels', 'video_search', 'Pexels');
    await seedPool(provider.id);
    const page = await listCapabilityEvents(provider.id);
    const answer = (await harness.raw('GET', `/capability-providers/${provider.id}/events`)).json as {
      data: unknown;
      nextCursor: unknown;
    };
    expect(page.data).toEqual(answer.data);
    expect(page.data.length).toBeGreaterThan(0);
    expect(page.data.some((event) => event.kind === 'credential_added')).toBe(true);
    expect(page.data.every((event) => typeof event.createdAt === 'number' && event.createdAt > 0)).toBe(true);
    const filtered = await listCapabilityEvents(provider.id, { kind: 'provider_created' });
    expect(filtered.data.every((event) => event.kind === 'provider_created')).toBe(true);
  });

  it('lists a whole capability in one request, capability-level events and deleted upstreams included', async () => {
    const provider = await seedProvider('pexels', 'video_search', 'Pexels');
    await seedPool(provider.id);
    await updateCapability('video_search', { enabled: false });
    await deleteCapabilityProvider(provider.id);
    const before = harness.calls.length;

    const page = await listCapabilityActivity('video_search', { limit: 100 });

    const requests = harness.calls.slice(before);
    expect(requests.map((call) => call.path)).toEqual(['/capabilities/video_search/events?limit=100']);
    const answer = (await harness.raw('GET', '/capabilities/video_search/events?limit=100')).json as {
      data: unknown;
      nextCursor: unknown;
    };
    expect(page.data).toEqual(answer.data);
    expect(page.data.some((event) => event.kind === 'provider_removed')).toBe(true);
    const toggled = page.data.find((event) => event.kind === 'capability_toggled');
    expect(toggled?.providerId).toBe('');
    expect(toggled?.actorLabel).toBe(getUserById(harness.adminId)?.username);
  });

  it('asks for the capability-level events with an empty providerId, which the query helper would drop', async () => {
    const provider = await seedProvider('pexels', 'video_search', 'Pexels');
    await updateCapability('video_search', { enabled: false });
    const before = harness.calls.length;

    const levelOnly = await listCapabilityActivity('video_search', {
      isCapabilityLevelOnly: true,
      kind: 'capability_toggled',
      limit: 5,
    });

    expect(harness.calls.slice(before).map((call) => call.path)).toEqual([
      '/capabilities/video_search/events?kind=capability_toggled&limit=5&providerId=',
    ]);
    expect(levelOnly.data.length).toBeGreaterThan(0);
    expect(levelOnly.data.every((event) => event.providerId === '')).toBe(true);
    const ofUpstream = await listCapabilityActivity('video_search', { providerId: provider.id });
    expect(ofUpstream.data.every((event) => event.providerId === provider.id)).toBe(true);
  });

  function seedJob(providerId: string, origin: 'api' | 'admin_test' = 'api'): string {
    return insertJob({
      capabilityId: 'ai_video',
      providerId,
      credentialId: '',
      userId: null,
      apiKeyId: null,
      upstreamTaskId: 'task-1',
      model: 'doubao-seedance-2-0-260128',
      paramsJson: JSON.stringify({ prompt: 'a calm lake at sunrise', duration: 4, resolution: '480p' }),
      deadlineAt: Date.now() + 600_000,
      origin,
      now: Date.now(),
    });
  }

  it('lists jobs in the admin view (no prompt) and cancels one with the upstream-still-bills notice', async () => {
    const provider = await seedProvider('ark-seedance', 'ai_video', 'Seedance');
    const id = seedJob(provider.id);
    seedJob(provider.id, 'admin_test');
    const page = await listCapabilityJobs();
    const answer = (await harness.raw('GET', '/capability-jobs')).json as { data: unknown };
    expect(page.data).toEqual(answer.data);
    expect(page.data).toHaveLength(2);
    expect(page.data.every((job) => job.params.prompt === undefined)).toBe(true);
    expect(page.data[0]?.params.promptChars).toBe('a calm lake at sunrise'.length);
    expect((await listCapabilityJobs({ status: 'running' })).data).toHaveLength(0);
    expect((await listCapabilityJobs({ status: 'queued' })).data).toHaveLength(2);

    const cancelled = await cancelCapabilityJob(id);
    expect(cancelled.job.status).toBe('cancelled');
    expect(cancelled.upstreamStillRunning).toBe(true);
    expect(cancelled.notice).toMatch(/upstream/i);
    await expect(cancelCapabilityJob(id)).rejects.toMatchObject({ status: 409, code: 'job_already_finished' });
  });

  it('sets, lists and removes a per-account override (the call that used to be a 400)', async () => {
    const set = await putCapabilityQuota({
      scopeType: 'user',
      scopeId: harness.adminId,
      capabilityId: 'ai_image',
      dailyLimit: 5,
    });
    expect(set.dailyLimit).toBe(5);
    expect(set.scopeLabel.length).toBeGreaterThan(0);
    const list = await listCapabilityQuotas('user');
    expect(list).toEqual(await rawData('GET', '/capability-quotas?scopeType=user'));
    expect(list).toHaveLength(1);
    await putCapabilityQuota({ scopeType: 'user', scopeId: harness.adminId, capabilityId: 'ai_image', dailyLimit: 0 });
    expect((await listCapabilityQuotas('user'))[0]?.dailyLimit).toBe(0);
    await deleteCapabilityQuota({ scopeType: 'user', scopeId: harness.adminId, capabilityId: 'ai_image' });
    expect(await listCapabilityQuotas('user')).toEqual([]);
    expect(await listCapabilityQuotas('key')).toEqual([]);
  });

  function seedAsset(id: string, bytes: number, overrides: Partial<MediaAssetRow> = {}): void {
    insertAsset({
      id,
      kind: 'image',
      mime: 'image/png',
      bytes,
      sha256: `sha-${id}`,
      storage_path: `ab/${id}.png`,
      width: 1024,
      height: 1024,
      duration_ms: null,
      title: `Asset ${id}`,
      origin: 'generated',
      capability_id: 'ai_image',
      provider_id: null,
      job_id: null,
      user_id: harness.adminId,
      owner_api_key_id: null,
      attribution_json: null,
      expires_at: null,
      deleted_at: null,
      created_at: Date.now(),
      ...overrides,
    });
  }

  it('lists live assets with total usage and the largest owners, and deletes one', async () => {
    seedAsset('a1', 3000);
    seedAsset('a2', 1000, { expires_at: Date.now() - 1000 });
    const page = await listAdminMediaAssets();
    const answer = (await harness.raw('GET', '/media-assets')).json as { data: unknown; usage: unknown };
    expect(page.data).toEqual(answer.data);
    expect(page.usage).toEqual(answer.usage);
    // An expired asset is not listed, but it still counts toward the owner's storage.
    expect(page.data.map((row) => row.id)).toEqual(['a1']);
    expect(page.usage.totalBytes).toBe(4000);
    expect(page.usage.topUsers[0]).toEqual({
      userId: harness.adminId,
      label: 'admin',
      bytes: 4000,
    });
    expect(page.data[0]?.url).toMatch(/^\/api\/v1\/media\/assets\//);
    expect((await listAdminMediaAssets({ userId: 'nobody' })).data).toEqual([]);
    expect((await listAdminMediaAssets({ kind: 'video' })).data).toEqual([]);

    await deleteAdminMediaAsset('a1');
    expect((await listAdminMediaAssets()).data).toEqual([]);
    await expect(deleteAdminMediaAsset('nope')).rejects.toMatchObject({ status: 404 });
  });

  it('previews a purge with the three counts apart, then really runs it', async () => {
    seedAsset('a1', 3000, { expires_at: Date.now() - 1000 });
    const dry = await purgeAdminMediaAssets({ dryRun: true });
    expect(dry).toEqual(await rawData('POST', '/media-assets/purge', { dryRun: true }));
    expect(Object.keys(dry).sort()).toEqual(['bytesFreed', 'filesRemoved', 'rowsRemoved', 'softDeleted']);
    expect(dry.softDeleted).toBe(1);
    expect(queryAll('SELECT id FROM media_assets WHERE deleted_at IS NOT NULL')).toHaveLength(0);
    const real = await purgeAdminMediaAssets({ dryRun: false });
    expect(real.softDeleted).toBe(1);
    expect(queryAll('SELECT id FROM media_assets WHERE deleted_at IS NOT NULL')).toHaveLength(1);
  });
});

describe('transport behaviour the pages rely on', () => {
  it('turns a missing session into the session-expired failure', async () => {
    vi.unstubAllGlobals();
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(JSON.stringify({ error: { message: 'unauthorized' } }), { status: 401 })),
    );
    await expect(listCapabilities()).rejects.toMatchObject({ status: 401 });
  });

  it('names an unknown capability as a 404 the console can show', async () => {
    await expect(getCapabilityGrants('nope' as never)).rejects.toMatchObject({ status: 404 });
  });
});
