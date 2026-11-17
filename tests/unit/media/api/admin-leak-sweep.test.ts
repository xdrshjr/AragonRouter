import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import * as capabilitiesRoute from '@/app/api/admin/capabilities/route';
import * as capabilityRoute from '@/app/api/admin/capabilities/[id]/route';
import * as grantsRoute from '@/app/api/admin/capabilities/[id]/grants/route';
import * as jobsRoute from '@/app/api/admin/capability-jobs/route';
import * as presetsRoute from '@/app/api/admin/capability-presets/route';
import * as providersRoute from '@/app/api/admin/capability-providers/route';
import * as providerRoute from '@/app/api/admin/capability-providers/[id]/route';
import * as credentialsRoute from '@/app/api/admin/capability-providers/[id]/credentials/route';
import * as credentialRoute from '@/app/api/admin/capability-providers/[id]/credentials/[credentialId]/route';
import * as credentialTestRoute from '@/app/api/admin/capability-providers/[id]/credentials/[credentialId]/test/route';
import * as bulkRoute from '@/app/api/admin/capability-providers/[id]/credentials/bulk/route';
import * as egressRoute from '@/app/api/admin/capability-providers/[id]/egress/route';
import * as capabilityEventsRoute from '@/app/api/admin/capabilities/[id]/events/route';
import * as eventsRoute from '@/app/api/admin/capability-providers/[id]/events/route';
import * as providerTestRoute from '@/app/api/admin/capability-providers/[id]/test/route';
import * as quotasRoute from '@/app/api/admin/capability-quotas/route';
import * as adminLogsRoute from '@/app/api/admin/logs/route';
import * as assetsRoute from '@/app/api/admin/media-assets/route';
import * as statsRoute from '@/app/api/admin/stats/route';
import * as memberAssetsRoute from '@/app/api/me/media/assets/route';
import * as memberJobsRoute from '@/app/api/me/media/jobs/route';
import * as memberLogsRoute from '@/app/api/me/logs/route';
import { closeDb, queryAll } from '@/lib/db';
import {
  LEAK_SECRET,
  apiRequest,
  beginAdminApiTest,
  paramsOf,
  readData,
  seedAsset,
  seedVideoJob,
  seedVideoUpstream,
  type AdminApiWorld,
  type Role,
  type StubCall,
} from './admin-fixtures';

/**
 * AC-11: no response of the media surface, and nothing it writes for later reading, ever
 * contains an upstream key, a fragment of an `Authorization` header or the stored
 * ciphertext. The upstream here is hostile on purpose: it rejects the key and echoes the
 * `Authorization` header it received back inside its error body, so every code path that
 * turns an upstream answer into text (probe reason, `last_error`, event detail, live-test
 * error, log row) has something to leak.
 */

let world: AdminApiWorld;

beforeEach(() => {
  world = beginAdminApiTest();
  world.upstream.answer = echoTheCredential;
});

afterEach(() => {
  world.dispose();
  closeDb();
});

function echoTheCredential(call: StubCall): Response {
  const received = call.headers.authorization ?? call.headers['x-api-key'] ?? LEAK_SECRET;
  const body = {
    error: {
      message:
        `Authorization: ${received} was rejected for key ${LEAK_SECRET}; ` +
        `x-api-key: ${LEAK_SECRET}; retry with ?token=${LEAK_SECRET}`,
      code: 'AuthenticationError',
    },
  };
  return new Response(JSON.stringify(body), { status: 401 });
}

/**
 * What a *redacted* echo of the hostile upstream looks like once the library has replaced the
 * key. The header name and the word `Bearer` survive in the upstream's own sentence; the
 * secret does not. This is the only place the word `Authorization` may appear, because it
 * is the upstream's sentence and carries no credential: any other mention would be our own
 * code serialising a request header.
 */
const REDACTED_HEADER_ECHO = /Authorization: (?:Bearer )?\[redacted\]/gi;

/** Does this text carry a key, an unredacted bearer token, a header of ours or a ciphertext? */
function leaksCredential(text: string, ciphertexts: readonly string[]): boolean {
  const rest = text.replace(REDACTED_HEADER_ECHO, '');
  return (
    rest.includes(LEAK_SECRET) ||
    /authorization/i.test(rest) ||
    /bearer\s+(?!\[redacted\])\S{8,}/i.test(rest) ||
    ciphertexts.some((secret) => secret.length > 0 && rest.includes(secret))
  );
}

interface Capture {
  name: string;
  text: string;
}

type Handler = (request: Request, context: never) => Promise<Response>;

/** One request of the sweep: which handler answers it, and what it is sent. */
interface Step {
  name: string;
  handler: Handler;
  method: string;
  path: string;
  body?: unknown;
  params?: Record<string, string>;
  role?: Role;
}

/** A step whose method is the first word of its name (`PATCH credential` sends a PATCH). */
function step(name: string, handler: Handler, path: string, more: Partial<Step> = {}): Step {
  return { name, handler, method: name.split(' ')[0] as string, path, ...more };
}

/** Every response text the sweep collects, with the request that produced it. */
class Sweep {
  readonly captures: Capture[] = [];

  async record(name: string, pending: Promise<Response>): Promise<Response> {
    const response = await pending;
    const text = await response.clone().text();
    this.captures.push({ name: `${name} -> ${response.status}`, text });
    return response;
  }

  async run(steps: readonly Step[]): Promise<void> {
    for (const entry of steps) {
      const request = apiRequest(entry.method, entry.path, { body: entry.body, role: entry.role });
      const context = paramsOf(entry.params ?? {}) as never;
      await this.record(entry.name, entry.handler(request, context));
    }
  }
}

const ROOT = '/api/admin';
const PROVIDERS = `${ROOT}/capability-providers`;

interface LeakyTarget {
  providerId: string;
  credentialId: string;
}

/** ARK authenticates with `Bearer <key>`; Pexels sends the bare key in `Authorization`. */
const ARK_UPSTREAM = { capabilityId: 'ai_image', preset: 'ark-seedream', name: 'Leaky' };
const PEXELS_UPSTREAM = { capabilityId: 'video_search', preset: 'pexels', name: 'Leaky Pexels' };

async function createLeakyUpstream(
  sweep: Sweep,
  upstream: Record<string, string> = ARK_UPSTREAM,
): Promise<LeakyTarget> {
  const created = await sweep.record(
    'POST /capability-providers',
    providersRoute.POST(apiRequest('POST', PROVIDERS, { body: upstream })),
  );
  const providerId = (await readData<{ id: string }>(created)).id;
  const added = await sweep.record(
    'POST credentials',
    credentialsRoute.POST(
      apiRequest('POST', `${PROVIDERS}/${providerId}/credentials`, {
        body: { key: LEAK_SECRET, label: 'Leaky key' },
      }),
      paramsOf({ id: providerId }),
    ),
  );
  expect((await readData<{ added: number }>(added)).added).toBe(1);
  const listed = await readData<Array<{ id: string }>>(
    await credentialsRoute.GET(
      apiRequest('GET', `${PROVIDERS}/${providerId}/credentials`),
      paramsOf({ id: providerId }),
    ),
  );
  return { providerId, credentialId: listed[0]?.id as string };
}

/** The reads: run before the writes and again after them, because writes create new text. */
function readSteps(target: LeakyTarget): Step[] {
  const provider = `${PROVIDERS}/${target.providerId}`;
  const own = { params: { id: target.providerId } };
  const image = { params: { id: 'ai_image' } };
  const member = { role: 'member' as const };
  return [
    step('GET /capabilities', capabilitiesRoute.GET, `${ROOT}/capabilities`),
    step('GET /capability-presets', presetsRoute.GET, `${ROOT}/capability-presets`),
    step('GET /capability-providers', providersRoute.GET, PROVIDERS),
    step('GET /capability-providers/{id}', providerRoute.GET, provider, own),
    step('GET egress', egressRoute.GET, `${provider}/egress`, own),
    step('GET credentials', credentialsRoute.GET, `${provider}/credentials`, own),
    step('GET events', eventsRoute.GET, `${provider}/events?limit=200`, own),
    step('GET capability events', capabilityEventsRoute.GET,
      `${ROOT}/capabilities/ai_image/events?limit=200`, image),
    step('GET grants', grantsRoute.GET, `${ROOT}/capabilities/ai_image/grants`, image),
    step('GET /capability-jobs', jobsRoute.GET, `${ROOT}/capability-jobs`),
    step('GET /capability-quotas', quotasRoute.GET, `${ROOT}/capability-quotas`),
    step('GET /media-assets', assetsRoute.GET, `${ROOT}/media-assets`),
    step('GET /admin/logs', adminLogsRoute.GET, `${ROOT}/logs?capability=ai_image`),
    step('GET /admin/stats', statsRoute.GET, `${ROOT}/stats?range=24h`),
    step('GET /me/logs', memberLogsRoute.GET, '/api/me/logs', member),
    step('GET /me/media/jobs', memberJobsRoute.GET, '/api/me/media/jobs', member),
    step('GET /me/media/assets', memberAssetsRoute.GET, '/api/me/media/assets', member),
  ];
}

/** The writes and tests: each one makes the hostile upstream answer or touches the pool. */
function writeSteps(target: LeakyTarget): Step[] {
  const provider = `${PROVIDERS}/${target.providerId}`;
  const credential = `${provider}/credentials/${target.credentialId}`;
  const own = { id: target.providerId };
  const ownKey = { id: target.providerId, credentialId: target.credentialId };
  const image = { id: 'ai_image' };
  return [
    step('POST test probe', providerTestRoute.POST, `${provider}/test`, {
      body: { mode: 'probe' }, params: own,
    }),
    step('POST credential test', credentialTestRoute.POST, `${credential}/test`, {
      params: ownKey,
    }),
    step('POST bulk test', bulkRoute.POST, `${provider}/credentials/bulk`, {
      body: { action: 'test', ids: [target.credentialId] }, params: own,
    }),
    step('POST test live', providerTestRoute.POST, `${provider}/test`, {
      body: { mode: 'live', confirmBilled: true }, params: own,
    }),
    step('POST credentials duplicate', credentialsRoute.POST, `${provider}/credentials`, {
      body: { key: LEAK_SECRET }, params: own,
    }),
    step('POST credentials batch', credentialsRoute.POST, `${provider}/credentials`, {
      body: { keys: `${LEAK_SECRET}\nshort` }, params: own,
    }),
    step('PATCH credential', credentialRoute.PATCH, credential, {
      body: { note: 'rotated' }, params: ownKey,
    }),
    step('PATCH provider', providerRoute.PATCH, provider, {
      body: { timeoutMs: 30_000 }, params: own,
    }),
    step('PUT egress', egressRoute.PUT, `${provider}/egress`, {
      body: { mode: 'direct' }, params: own,
    }),
    step('PUT grants', grantsRoute.PUT, `${ROOT}/capabilities/ai_image/grants`, {
      body: { basic: false }, params: image,
    }),
    step('PATCH capability', capabilityRoute.PATCH, `${ROOT}/capabilities/ai_image`, {
      body: { defaultDailyLimit: 9 }, params: image,
    }),
  ];
}

/** The free upstream sends the key bare, so its echo has no `Bearer` word to redact around. */
function bareKeySteps(target: LeakyTarget): Step[] {
  const provider = `${PROVIDERS}/${target.providerId}`;
  const own = { id: target.providerId };
  const ownKey = { id: target.providerId, credentialId: target.credentialId };
  return [
    step('POST pexels probe', providerTestRoute.POST, `${provider}/test`, {
      body: { mode: 'probe' }, params: own,
    }),
    step(
      'POST pexels credential test',
      credentialTestRoute.POST,
      `${provider}/credentials/${target.credentialId}/test`,
      { params: ownKey },
    ),
    step('POST pexels live', providerTestRoute.POST, `${provider}/test`, {
      body: { mode: 'live' }, params: own,
    }),
  ];
}

const TEXT_COLUMNS: ReadonlyArray<{ table: string; column: string }> = [
  { table: 'capability_events', column: 'detail' },
  { table: 'capability_events', column: 'label' },
  { table: 'capability_credentials', column: 'last_error' },
  { table: 'capability_credentials', column: 'note' },
  { table: 'capability_providers', column: 'last_test_reason' },
  { table: 'capability_providers', column: 'params_json' },
  { table: 'media_jobs', column: 'params_json' },
  { table: 'media_jobs', column: 'error_message' },
  { table: 'request_logs', column: 'error' },
];

function storedText(): Capture[] {
  return TEXT_COLUMNS.flatMap(({ table, column }) =>
    queryAll<{ value: string | null }>(`SELECT ${column} AS value FROM ${table}`).map((row) => ({
      name: `${table}.${column}`,
      text: row.value ?? '',
    })),
  );
}

function storedCiphertexts(): string[] {
  return queryAll<{ key_enc: string; key_fingerprint: string }>(
    'SELECT key_enc, key_fingerprint FROM capability_credentials',
  ).flatMap((row) => [row.key_enc, row.key_fingerprint]);
}

describe('AC-11: the leak detector itself', () => {
  it('flags_a_key_a_live_bearer_token_a_header_of_ours_and_a_ciphertext', () => {
    expect(leaksCredential(`rejected ${LEAK_SECRET}`, [])).toBe(true);
    expect(leaksCredential('Authorization: Bearer abcdef0123456789', [])).toBe(true);
    expect(leaksCredential('the Authorization header was sent', [])).toBe(true);
    expect(leaksCredential('stored sealed:abc123', ['sealed:abc123'])).toBe(true);
  });

  it('accepts_the_redacted_echo_of_an_upstream_sentence_and_plain_text', () => {
    expect(leaksCredential('say: Authorization: Bearer [redacted] was rejected', [])).toBe(false);
    expect(leaksCredential('Authorization: [redacted]', [])).toBe(false);
    expect(leaksCredential('the upstream rejected the credential (HTTP 401)', [])).toBe(false);
  });
});

describe('AC-11: nothing of an upstream credential reaches a response or a stored text', () => {
  it('keeps_the_secret_and_every_authorization_fragment_out_of_every_endpoint', async () => {
    const sweep = new Sweep();
    const target = await createLeakyUpstream(sweep);
    const pexels = await createLeakyUpstream(sweep, PEXELS_UPSTREAM);
    // Rows that exist to be listed, so the list endpoints have more than the upstream to show.
    const video = seedVideoUpstream();
    seedVideoJob({ providerId: video.provider.id, credentialId: video.credentialId, userId: null });
    seedAsset({ userId: null });

    await sweep.run(readSteps(target));
    await sweep.run(writeSteps(target));
    await sweep.run(bareKeySteps(pexels));
    await sweep.run(readSteps(target));
    await sweep.run(readSteps(pexels));

    // The test only means something if the hostile upstream really was asked and really
    // did echo the key: otherwise "nothing leaked" would be trivially true.
    const sent = world.upstream.calls.filter((call) =>
      call.headers.authorization?.includes(LEAK_SECRET),
    );
    expect(sent.length).toBeGreaterThanOrEqual(3);
    expect(sweep.captures.length).toBeGreaterThan(40);

    const ciphertexts = storedCiphertexts();
    const offenders = [...sweep.captures, ...storedText()].filter(({ text }) =>
      leaksCredential(text, ciphertexts),
    );
    expect(offenders.map((entry) => entry.name)).toEqual([]);
  });

  it('really_recorded_a_failure_for_the_hostile_key_so_stored_texts_were_exercised', async () => {
    const sweep = new Sweep();
    const target = await createLeakyUpstream(sweep);
    await sweep.run(writeSteps(target));

    const [credential] = queryAll<{ health: string; last_error: string | null }>(
      'SELECT health, last_error FROM capability_credentials',
    );
    const kinds = queryAll<{ kind: string }>('SELECT DISTINCT kind FROM capability_events').map(
      (row) => row.kind,
    );
    expect(credential?.health).toBe('invalid');
    expect(credential?.last_error).toEqual(expect.any(String));
    expect(kinds).toEqual(expect.arrayContaining(['credential_tested', 'health_changed']));
  });

  it('keeps_the_echoed_key_out_of_the_error_of_a_failed_live_test', async () => {
    const sweep = new Sweep();
    const target = await createLeakyUpstream(sweep);

    const response = await providerTestRoute.POST(
      apiRequest('POST', `${PROVIDERS}/${target.providerId}/test`, {
        body: { mode: 'live', confirmBilled: true },
      }),
      paramsOf({ id: target.providerId }),
    );

    const result = await readData<{ ok: boolean; error: { message: string } | null }>(response);
    expect(result.ok).toBe(false);
    expect(result.error?.message ?? '').not.toContain(LEAK_SECRET);
  });
});
