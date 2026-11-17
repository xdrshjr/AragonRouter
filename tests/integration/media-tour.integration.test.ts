import { describe, expect, it } from 'vitest';
import * as capabilitiesRoute from '@/app/api/admin/capabilities/route';
import * as eventsRoute from '@/app/api/admin/capability-providers/[id]/events/route';
import * as providersRoute from '@/app/api/admin/capability-providers/route';
import * as presetsRoute from '@/app/api/admin/capability-presets/route';
import * as quotasRoute from '@/app/api/admin/capability-quotas/route';
import * as jobsAdminRoute from '@/app/api/admin/capability-jobs/route';
import * as adminLogsRoute from '@/app/api/admin/logs/route';
import * as mediaAssetsRoute from '@/app/api/admin/media-assets/route';
import * as statsRoute from '@/app/api/admin/stats/route';
import * as meAssetsRoute from '@/app/api/me/media/assets/route';
import * as meJobsRoute from '@/app/api/me/media/jobs/route';
import * as meLogsRoute from '@/app/api/me/logs/route';
import * as clientCapabilitiesRoute from '@/app/api/v1/capabilities/route';
import * as speechRoute from '@/app/api/v1/media/audio/speech/route';
import * as imagesRoute from '@/app/api/v1/media/images/generations/route';
import * as jobRoute from '@/app/api/v1/media/jobs/[id]/route';
import * as imageSearchRoute from '@/app/api/v1/media/search/images/route';
import * as soundSearchRoute from '@/app/api/v1/media/search/sounds/route';
import * as videoSearchRoute from '@/app/api/v1/media/search/videos/route';
import * as videosRoute from '@/app/api/v1/media/videos/generations/route';
import { runSchedulerBeat } from '@/lib/media/jobs/scheduler';
import type { JobDto, ProbeResultDto, ProviderDto } from '@/lib/media/view-types';
import {
  UPSTREAM_KINDS,
  WRONG_STUB_KEY,
  addKey,
  createMember,
  createUpstream,
  expectNoSecretLeaks,
  freezeClock,
  listCredentials,
  provisionUpstream,
  readTranscript,
  send,
  testUpstream,
  useMediaWorld,
  type Actor,
  type Reply,
  type RouteHandler,
  type UpstreamKind,
} from './media-harness';

/**
 * AC-11 over a whole session, AC-14 end to end, and the scrubbing of every authentication
 * style.
 *
 * The leak scan already runs after every test (see `useMediaWorld`); the first test here is
 * the literal reading of AC-11: set up all six capabilities, use them, read every admin and
 * member surface that lists anything, and only then scan everything that was said and stored.
 * The stub echoes a rejected credential in its 401 bodies, so the scan is looking for text that
 * really did arrive at the gateway.
 */

const world = useMediaWorld({ stub: { echoCredentials: true } });

function providerPath(provider: ProviderDto): string {
  return `/api/admin/capability-providers/${provider.id}`;
}

/** The operator's own label of every upstream: the tour gives them a recognisable prefix. */
const OPERATOR_LABEL = 'operator-private';

/** Replies a member got, split by whether they may legitimately carry catalogue URLs. */
interface MemberReplies {
  /** Generation and job answers: relative asset URLs only, nothing of the upstream's address. */
  generation: Reply[];
  /** Search answers: the catalogue's own file URLs (the stub's CDN shares the API's origin). */
  catalogue: Reply[];
}

async function mustOk(reply: Reply): Promise<Reply> {
  expect(reply.status, `${reply.text.slice(0, 300)}`).toBeLessThan(300);
  return reply;
}

async function runLiveTests(providers: Map<UpstreamKind, ProviderDto>): Promise<void> {
  for (const [kind, provider] of providers) {
    if (kind === 'video') continue;
    const probe = await testUpstream(world, provider.id, { mode: 'probe' });
    expect(probe.data<ProbeResultDto>().outcome, kind).toBe('ok');
    const live = await testUpstream(world, provider.id, { mode: 'live', confirmBilled: true });
    expect(live.data<{ ok: boolean }>().ok, `${kind}: ${live.text}`).toBe(true);
  }
}

async function useEveryCapability(member: Actor, replies: MemberReplies): Promise<void> {
  const clock = freezeClock();
  const generation: Array<() => Promise<Reply>> = [
    () => send(imagesRoute.POST, 'POST', '/i', { as: member, body: { prompt: 'a cat', count: 2 } }),
    () => send(speechRoute.POST, 'POST', '/s', { as: member, body: { text: 'hello there' } }),
  ];
  const catalogue: Array<() => Promise<Reply>> = [
    () => send(imageSearchRoute.POST, 'POST', '/a', { as: member, body: { query: 'ocean' } }),
    () => send(videoSearchRoute.POST, 'POST', '/b', { as: member, body: { query: 'ocean' } }),
    () => send(soundSearchRoute.POST, 'POST', '/c', { as: member, body: { query: 'rain' } }),
  ];
  for (const call of generation) replies.generation.push(await mustOk(await call()));
  for (const call of catalogue) replies.catalogue.push(await mustOk(await call()));
  const submitted = await mustOk(
    await send(videosRoute.POST, 'POST', '/v', {
      as: member,
      body: { prompt: 'a calm lake', duration: 5 },
    }),
  );
  replies.generation.push(submitted);
  const { id } = submitted.data<{ job: JobDto }>().job;
  for (let beat = 0; beat < 4; beat += 1) {
    clock.advance(31_000);
    await runSchedulerBeat();
  }
  const finished = await send(jobRoute.GET, 'GET', `/api/v1/media/jobs/${id}`, {
    as: member,
    params: { id },
  });
  expect(finished.data<{ job: JobDto }>().job.status).toBe('succeeded');
  replies.generation.push(finished);
}

describe('everything said and stored during a whole session (AC-11)', () => {
  it('leaks_no_key_and_no_authorization_fragment_on_any_admin_or_member_surface', async () => {
    const providers = new Map<UpstreamKind, ProviderDto>();
    for (const kind of Object.keys(UPSTREAM_KINDS) as UpstreamKind[]) {
      const name = `${OPERATOR_LABEL}-${kind}`;
      providers.set(kind, await provisionUpstream(world, kind, { name }));
    }
    // An upstream that rejects its key as well, so error text exists on every surface too.
    const broken = await createUpstream(world, 'photos', { name: 'second photos' });
    await addKey(world, broken.id, WRONG_STUB_KEY, 'typo');
    await runLiveTests(providers);
    const member = await createMember('mia');
    const replies: MemberReplies = { generation: [], catalogue: [] };
    await useEveryCapability(member.apiKey, replies);
    await testUpstream(world, broken.id, { mode: 'probe' });
    await send(quotasRoute.PUT, 'PUT', '/q', {
      as: world.admin,
      body: { scopeType: 'user', scopeId: member.id, capabilityId: 'ai_image', dailyLimit: 9 },
    });

    // Every surface that lists something, as the admin and as the member.
    const adminReads: Array<[RouteHandler, string]> = [
      [capabilitiesRoute.GET, '/api/admin/capabilities'],
      [presetsRoute.GET, '/api/admin/capability-presets'],
      [providersRoute.GET, '/api/admin/capability-providers'],
      [jobsAdminRoute.GET, '/api/admin/capability-jobs'],
      [quotasRoute.GET, '/api/admin/capability-quotas'],
      [mediaAssetsRoute.GET, '/api/admin/media-assets'],
      [adminLogsRoute.GET, '/api/admin/logs'],
      [statsRoute.GET, '/api/admin/stats'],
    ];
    for (const [handler, path] of adminReads) {
      await mustOk(await send(handler, 'GET', path, { as: world.admin }));
    }
    for (const provider of [...providers.values(), broken]) {
      await listCredentials(world, provider.id);
      await mustOk(
        await send(eventsRoute.GET, 'GET', `${providerPath(provider)}/events`, {
          as: world.admin,
          params: { id: provider.id },
        }),
      );
    }
    const memberReads: Array<[RouteHandler, string]> = [
      [clientCapabilitiesRoute.GET, '/api/v1/capabilities'],
      [meAssetsRoute.GET, '/api/me/media/assets'],
      [meJobsRoute.GET, '/api/me/media/jobs'],
    ];
    for (const [handler, path] of memberReads) {
      const reply = await send(handler, 'GET', path, { as: member.session });
      replies.generation.push(await mustOk(reply));
    }

    // The member's own log is read too (it is scanned for secrets like everything else). It
    // keeps the relay's long-standing columns, `upstream` (the operator's label) among them,
    // so it is not part of the "member never learns the upstream" check below.
    await mustOk(await send(meLogsRoute.GET, 'GET', '/api/me/logs', { as: member.session }));

    // A real tour, not an empty one: dozens of answers and rows were produced.
    expect(readTranscript().length).toBeGreaterThan(40);
    expectNoSecretLeaks();
    // And a member never learns which upstream served them, or where it lives.
    for (const reply of [...replies.generation, ...replies.catalogue]) {
      expect(reply.text).not.toContain(OPERATOR_LABEL);
    }
    for (const reply of replies.generation) {
      expect(reply.text).not.toContain(new URL(world.stub.baseUrl).host);
    }
  });
});

/* ------------------------------------------------------------------ scrubbing per auth style */

type WrongKeyCall = (member: Actor) => Promise<Reply>;

const SCRUB_CASES: Array<{ kind: UpstreamKind; style: string; call: WrongKeyCall }> = [
  {
    kind: 'image',
    style: 'Authorization: Bearer',
    call: (member) =>
      send(imagesRoute.POST, 'POST', '/i', { as: member, body: { prompt: 'a cat' } }),
  },
  {
    kind: 'speech',
    style: 'X-Api-Key',
    call: (member) => send(speechRoute.POST, 'POST', '/s', { as: member, body: { text: 'hello' } }),
  },
  {
    kind: 'photos',
    style: 'Authorization: Client-ID',
    call: (member) =>
      send(imageSearchRoute.POST, 'POST', '/a', { as: member, body: { query: 'ocean' } }),
  },
  {
    kind: 'clips',
    style: 'Authorization: <bare key>',
    call: (member) =>
      send(videoSearchRoute.POST, 'POST', '/b', { as: member, body: { query: 'ocean' } }),
  },
  {
    kind: 'sounds',
    style: 'Authorization: Token',
    call: (member) =>
      send(soundSearchRoute.POST, 'POST', '/c', { as: member, body: { query: 'rain' } }),
  },
];

describe('an upstream that echoes the key it rejected (AC-11, R-12)', () => {
  it.each(SCRUB_CASES)(
    'scrubs the $style credential from the client answer, last_error and the event timeline',
    async ({ kind, call }) => {
      const provider = await createUpstream(world, kind);
      await addKey(world, provider.id, WRONG_STUB_KEY, 'typo');
      const member = await createMember(`scrub-${kind}`);

      const reply = await call(member.apiKey);

      expect([reply.status, reply.errorCode()]).toEqual([503, 'capability_unavailable']);
      const [credential] = await listCredentials(world, provider.id);
      // The echo really arrived (the stub wrote the sent credential into its body) and was
      // cut out before it was stored. The scan after the test covers every table.
      expect(credential?.lastError ?? '').toMatch(/received/);
      expect(credential?.lastError ?? '').not.toContain(WRONG_STUB_KEY);
      expect(credential?.lastStatus).toBe(401);
      const events = await send(
        eventsRoute.GET,
        'GET',
        `/api/admin/capability-providers/${provider.id}/events?kind=health_changed`,
        { as: world.admin, params: { id: provider.id } },
      );
      expect(events.data<Array<{ toHealth: string }>>()[0]?.toHealth).toBe('invalid');
    },
  );
});

/* ------------------------------------------------------------------ AC-14 */

describe('who sees which media rows (AC-14)', () => {
  it('shows_a_member_only_their_own_rows_and_the_admin_a_capability_filter', async () => {
    await provisionUpstream(world, 'image');
    await provisionUpstream(world, 'speech');
    const ann = await createMember('ann');
    const bob = await createMember('bob');
    // Ann calls with the browser cookie (no key), Bob with a key.
    const cookieCall = await send(imagesRoute.POST, 'POST', '/i', {
      as: ann.session,
      body: { prompt: 'by cookie' },
    });
    expect(cookieCall.status, cookieCall.text).toBe(200);
    await mustOk(
      await send(imagesRoute.POST, 'POST', '/i', { as: bob.apiKey, body: { prompt: 'by key' } }),
    );
    await mustOk(
      await send(speechRoute.POST, 'POST', '/s', { as: ann.apiKey, body: { text: 'ann speaks' } }),
    );

    const annLogs = await send(meLogsRoute.GET, 'GET', '/api/me/logs', { as: ann.session });
    const rows = annLogs.json<{ data: Array<Record<string, unknown>> }>().data;
    expect(rows.map((row) => row.capability).sort()).toEqual(['ai_image', 'tts']);
    expect(rows.every((row) => row.userId === ann.id && row.protocol === 'media')).toBe(true);
    const onlyImages = await send(meLogsRoute.GET, 'GET', '/api/me/logs?capability=ai_image', {
      as: ann.session,
    });
    expect(onlyImages.json<{ data: unknown[] }>().data).toHaveLength(1);
    const unknown = await send(meLogsRoute.GET, 'GET', '/api/me/logs?capability=nope', {
      as: ann.session,
    });
    expect(unknown.status).toBe(400);

    const adminImages = await send(
      adminLogsRoute.GET,
      'GET',
      '/api/admin/logs?capability=ai_image',
      { as: world.admin },
    );
    expect(adminImages.json<{ data: unknown[] }>().data).toHaveLength(2);
    const stats = await send(statsRoute.GET, 'GET', '/api/admin/stats', { as: world.admin });
    const payload = stats.data<{
      byModel: unknown[];
      byCapability?: Array<{ capability: string; requests: number; errors: number }>;
    }>();
    // A picture has no token count and no relay model: the relay tables stay empty.
    expect(payload.byModel).toEqual([]);
    expect(payload.byCapability?.find((entry) => entry.capability === 'ai_image')).toMatchObject({
      requests: 2,
      errors: 0,
    });
  });
});
