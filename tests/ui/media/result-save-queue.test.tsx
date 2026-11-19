/**
 * AC-44 (2), Studio half (RX-1 / R-34): saving search results is one request at a time.
 *
 * The server counts a save against the member's concurrency budget (two slots, shared with
 * image and speech generation), so a Studio that fired every click at once would earn a
 * `too_many_inflight` from the third save on and lock generation out meanwhile. The hook under
 * test is the REAL `useResultSave` on the real React runtime, talking through the real console
 * client to the real route handlers and gateway; only the upstreams and their CDN are stubbed,
 * and the CDN is held back so a save stays in flight for as long as a test wants.
 */

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { generateMediaImages, type SearchItemDto } from '@/components/console/api';
import { saveKeyOf } from '@/components/console/media/save-states';
import { useResultSave, type ResultSave } from '@/components/console/media/use-result-save';
import { closeDb } from '@/lib/db';
import { authorizeCapabilityAccess } from '@/lib/media/access';
import {
  STUB_HOSTS,
  beginMediaApiTest,
  makeMember,
  provisionCapability,
  resolveCaller,
  type Account,
  type MediaApiWorld,
} from '../../unit/media/api/fixtures';
import { installHeadlessDom, renderHeadless, until, type HookHost } from './support/hook-host';
import { createMediaHarness, type MediaHarness } from './support/media-harness';

const INGEST_PATH = '/api/v1/media/ingest';
const CATALOGUE = 'image_search';

function resultItem(n: number): SearchItemDto {
  return {
    id: `r${n}`,
    title: null,
    description: `photo ${n}`,
    width: 640,
    height: 480,
    durationMs: null,
    color: null,
    thumbUrl: `https://${STUB_HOSTS.unsplashCdn}/photo-${n}-t`,
    previewUrl: null,
    downloadUrl: `https://${STUB_HOSTS.unsplashCdn}/photo-${n}-f`,
    authorName: 'Ada',
    authorUrl: null,
    pageUrl: `https://unsplash.com/photos/photo-${n}`,
    downloadLocation: null,
    tags: [],
    license: null,
    waveformUrl: null,
  };
}

/** The catalogue CDN, held back: a save stays in flight until the test lets it go. */
interface CdnGate {
  /** Downloads that have started and not finished. */
  inFlight: number;
  /** The most downloads that were ever in flight at the same moment. */
  peak: number;
  /** Downloads that reached the CDN, in total. */
  started: number;
  /** Downloads waiting for the test to release them. */
  waiting: number;
  /** Photo numbers whose download the CDN answers with a 404. */
  readonly missing: Set<number>;
  releaseNext: () => void;
  releaseAll: () => void;
  restore: () => void;
}

function holdCdn(world: MediaApiWorld): CdnGate {
  const stub = world.stub as { fetch: typeof fetch };
  const inner = stub.fetch;
  const releases: Array<() => void> = [];
  let isReleasingAll = false;
  const gate: CdnGate = {
    inFlight: 0,
    peak: 0,
    started: 0,
    waiting: 0,
    missing: new Set<number>(),
    releaseNext: () => releases.shift()?.(),
    releaseAll: () => {
      isReleasingAll = true;
      for (const release of releases.splice(0)) release();
    },
    restore: () => {
      stub.fetch = inner;
    },
  };
  stub.fetch = async (input, init) => {
    const url = new URL(input instanceof URL ? input.href : String(input));
    if (url.hostname !== STUB_HOSTS.unsplashCdn) return inner(input, init);
    gate.started += 1;
    gate.inFlight += 1;
    gate.peak = Math.max(gate.peak, gate.inFlight);
    try {
      if (!isReleasingAll) {
        gate.waiting += 1;
        await new Promise<void>((resolve) => releases.push(resolve));
        gate.waiting -= 1;
      }
      const photo = Number(/photo-(\d+)-f/.exec(url.pathname)?.[1]);
      if (gate.missing.has(photo)) return new Response('gone', { status: 404 });
      return await inner(input, init);
    } finally {
      gate.inFlight -= 1;
    }
  };
  return gate;
}

describe('saving search results one request at a time', () => {
  let world: MediaApiWorld;
  let member: Account;
  let restoreDom: () => Promise<void>;
  let harness: MediaHarness;
  let host: HookHost<ResultSave> | null = null;
  let gate: CdnGate;
  let spent = 0;
  let saved = 0;

  /** Click "save" on result `n` the way the Studio does. */
  function click(saver: HookHost<ResultSave>, item: SearchItemDto): Promise<void> {
    return saver.act(() => saver.current.save(item));
  }

  /** The entries by plain result id: the queue is under test here, not the key format. */
  const states = (): Record<string, string> => {
    const prefix = saveKeyOf(CATALOGUE, '');
    return Object.fromEntries(
      Object.entries(host?.current.saveStates ?? {}).map(([key, state]) => [
        key.startsWith(prefix) ? key.slice(prefix.length) : key,
        state,
      ]),
    );
  };

  /** Wait for React to render `expected`, then let the assertion print a readable diff. */
  async function expectStates(expected: Record<string, string>): Promise<void> {
    const label = `the entries to read ${JSON.stringify(expected)}`;
    await until(() => JSON.stringify(states()) === JSON.stringify(expected), label).catch(
      () => undefined,
    );
    expect(states()).toEqual(expected);
  }

  const ingestCalls = (): number =>
    harness.calls.filter((call) => call.path === INGEST_PATH).length;

  function mountSaver(onSavedHook?: () => void): HookHost<ResultSave> {
    host = renderHeadless(() =>
      useResultSave({
        capabilityId: CATALOGUE,
        creditUrl: null,
        onSpent: () => {
          spent += 1;
        },
        onSaved: () => {
          saved += 1;
          onSavedHook?.();
        },
      }),
    );
    return host;
  }

  beforeAll(() => {
    restoreDom = installHeadlessDom();
    world = beginMediaApiTest({ MEDIA_MAX_INFLIGHT_PER_CALLER: '2' });
    provisionCapability('image_search');
    provisionCapability('ai_image');
    member = makeMember('save-queue-alice');
  });

  afterAll(async () => {
    world.dispose();
    closeDb();
    await restoreDom();
  });

  beforeEach(() => {
    world.resetTraffic();
    spent = 0;
    saved = 0;
    harness = createMediaHarness(world, member.cookie.cookie ?? null);
    vi.stubGlobal('fetch', harness.fetch);
    gate = holdCdn(world);
  });

  afterEach(() => {
    gate.releaseAll();
    host?.unmount();
    host = null;
    gate.restore();
    vi.unstubAllGlobals();
  });

  it('runs_five_quick_saves_one_after_another_and_saves_all_of_them', async () => {
    const saver = mountSaver();

    const pending = [1, 2, 3, 4, 5].map((n) => click(saver, resultItem(n)));

    // Every queued entry reads as saving at once, not only the one that is running.
    expect(Object.keys(states())).toHaveLength(5);
    expect(new Set(Object.values(states()))).toEqual(new Set(['saving']));
    for (let step = 1; step <= 5; step += 1) {
      await until(() => gate.started === step, `download ${step} to start`);
      expect(gate.inFlight).toBe(1);
      expect(ingestCalls()).toBe(step);
      gate.releaseNext();
    }
    await Promise.all(pending);

    expect(gate.peak).toBe(1);
    await expectStates({ r1: 'saved', r2: 'saved', r3: 'saved', r4: 'saved', r5: 'saved' });
    expect(saved).toBe(5);
    expect(spent).toBe(5);
  });

  it('lets_one_failing_save_end_only_its_own_entry', async () => {
    gate.missing.add(2);
    const saver = mountSaver();

    const pending = [1, 2, 3].map((n) => click(saver, resultItem(n)));
    gate.releaseAll();
    await Promise.all(pending);

    await expectStates({ r1: 'saved', r2: 'failed', r3: 'saved' });
    expect(saved).toBe(2);
    expect(spent).toBe(3);
  });

  it('keeps_an_entry_saved_when_the_refresh_that_follows_it_fails', async () => {
    // The asset is stored; a failing callback must neither mark it failed (a retry would store
    // it twice) nor stop the entries behind it.
    const saver = mountSaver(() => {
      throw new Error('the library refresh failed');
    });

    const outcomes = await Promise.allSettled(
      [1, 2].map((n) => {
        const pending = click(saver, resultItem(n));
        gate.releaseAll();
        return pending;
      }),
    );

    expect(outcomes.map((outcome) => outcome.status)).toEqual(['rejected', 'rejected']);
    await expectStates({ r1: 'saved', r2: 'saved' });
    expect(ingestCalls()).toBe(2);
  });

  it('keeps_a_slot_free_so_an_image_can_still_be_generated_while_saves_are_queued', async () => {
    const saver = mountSaver();
    const pending = [1, 2, 3].map((n) => click(saver, resultItem(n)));
    await until(() => gate.waiting >= 1, 'the first download to start');

    const generated = await generateMediaImages({ prompt: 'a red apple' });

    expect(generated.assets).toHaveLength(1);
    gate.releaseAll();
    await Promise.all(pending);
    await expectStates({ r1: 'saved', r2: 'saved', r3: 'saved' });
  });

  it('starts_nothing_new_once_the_component_has_unmounted', async () => {
    const saver = mountSaver();
    const pending = [1, 2, 3].map((n) => click(saver, resultItem(n)));
    await until(() => gate.waiting >= 1, 'the first download to start');

    saver.unmount();
    gate.releaseAll();
    await Promise.all(pending);

    expect(ingestCalls()).toBe(1);
    expect(gate.peak).toBe(1);
  });

  it('does_not_queue_a_result_that_has_nothing_to_download', async () => {
    const saver = mountSaver();
    gate.releaseAll();

    await click(saver, { ...resultItem(9), downloadUrl: null });

    expect(states()).toEqual({});
    expect(ingestCalls()).toBe(0);
  });

  it('marks_a_save_the_server_refused_as_failed_and_lets_the_member_try_again', async () => {
    // Another tab or a script holds both slots: the server answers too_many_inflight.
    const caller = resolveCaller(member.cookie);
    const holders = [1, 2].map(() => authorizeCapabilityAccess(caller, 'ai_image', { units: 1 }));
    const saver = mountSaver();

    await click(saver, resultItem(1));
    await expectStates({ r1: 'failed' });

    for (const holder of holders) if (holder.ok) holder.release();
    gate.releaseAll();
    await click(saver, resultItem(1));

    await expectStates({ r1: 'saved' });
  });
});
