/**
 * The capability-awareness client: request shapes (path, method, body) and the readers that
 * turn answers into console types. Every reader gets malformed input, because a drifted or
 * truncated payload must blank one cell, never the tab.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  ApiError,
  fetchCapabilitySnapshot,
  patchAgentConfig,
  runCapabilityDryRun,
} from '@/components/console/api';
import {
  normalizeCapabilityDryRun,
  normalizeCapabilitySnapshot,
} from '@/components/console/api/intelligence-capability';
import {
  normalizeCapabilitySettings,
  normalizeConfig,
} from '@/components/console/api/intelligence-shapes';
import {
  CAPABILITY_IDS,
  DEFAULT_CAPABILITY_SETTINGS,
  type CapabilityDryRunRequest,
} from '@/components/console/intelligence/capability/capability-types';
import { dryRunFixture, snapshotFixture } from './support/capability-fixtures';

interface Call {
  url: string;
  init: RequestInit;
}

function stubFetch(responder: (call: Call) => Response): Call[] {
  const calls: Call[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init: RequestInit) => {
      const call = { url, init };
      calls.push(call);
      return responder(call);
    }),
  );
  return calls;
}

const json = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('requests', () => {
  it('reads the snapshot for the chosen window', async () => {
    const calls = stubFetch(() => json({ data: snapshotFixture({ days: 30 }) }));
    const snapshot = await fetchCapabilitySnapshot(30);
    expect(calls[0]?.url).toBe('/api/admin/agent/capability?days=30');
    expect(snapshot.days).toBe(30);
    expect(snapshot.coverage).toHaveLength(6);
  });

  it('posts the dry-run body as it is', async () => {
    const calls = stubFetch(() => json({ data: dryRunFixture() }));
    const body: CapabilityDryRunRequest = {
      text: 'draw a cat',
      toolNames: ['Bash'],
      tier: 'basic',
      locale: 'en',
    };
    const result = await runCapabilityDryRun(body);
    expect(calls[0]?.url).toBe('/api/admin/agent/capability/dry-run');
    expect(calls[0]?.init.method).toBe('POST');
    expect(JSON.parse(String(calls[0]?.init.body))).toEqual(body);
    expect(result.hits).toEqual([{ id: 'ai_image', rule: 'en.image.make' }]);
  });

  it('writes settings through the existing config patch, not a second endpoint', async () => {
    const calls = stubFetch(() => json({ data: { capability: { enabled: true, maxCards: 3 } } }));
    const config = await patchAgentConfig({ capability: { enabled: true, maxCards: 3 } });
    expect(calls[0]?.url).toBe('/api/admin/agent/config');
    expect(calls[0]?.init.method).toBe('PATCH');
    expect(JSON.parse(String(calls[0]?.init.body))).toEqual({
      capability: { enabled: true, maxCards: 3 },
    });
    expect(config.capability.enabled).toBe(true);
    expect(config.capability.maxCards).toBe(3);
    expect(config.capability.budgetUnits).toBe(DEFAULT_CAPABILITY_SETTINGS.budgetUnits);
  });

  it('surfaces a refused request as an ApiError the tab can show', async () => {
    stubFetch(() => json({ error: { message: 'Administrator access required', code: 'forbidden' } }, 403));
    await expect(fetchCapabilitySnapshot(7)).rejects.toBeInstanceOf(ApiError);
  });

  it('treats a payload that is not an object as a protocol fault', async () => {
    stubFetch(() => json({ data: 'nope' }));
    await expect(fetchCapabilitySnapshot(7)).rejects.toBeInstanceOf(ApiError);
    await expect(
      runCapabilityDryRun({ text: 'x', toolNames: [], tier: 'basic', locale: 'en' }),
    ).rejects.toBeInstanceOf(ApiError);
  });
});

describe('normalizeCapabilitySettings', () => {
  it('reads the server defaults for nothing at all', () => {
    for (const raw of [undefined, null, 'x', 7, [], {}]) {
      expect(normalizeCapabilitySettings(raw)).toEqual(DEFAULT_CAPABILITY_SETTINGS);
    }
  });

  it('keeps valid values and replaces wrongly typed ones one by one', () => {
    const settings = normalizeCapabilitySettings({
      enabled: true,
      sources: { lexicon: false, reflection: 'yes', gap: null },
      budgetUnits: 'lots',
      maxCards: 3,
      stickyTurns: Number.NaN,
      compactWithinSec: 120,
      pass: { enabled: false, ttlSec: '600' },
      publicOrigin: 42,
      exclude: ['tts', 'nope', 7, 'ai_image', 'tts'],
      studioPointer: 'no',
      intake: { enabled: 'no', waitMs: 'slow', detachOnLexiconHit: false, followThrough: null },
    });
    expect(settings).toEqual({
      enabled: true,
      sources: { lexicon: false, reflection: true, gap: true, intake: true },
      budgetUnits: 2000,
      maxCards: 3,
      stickyTurns: 4,
      compactWithinSec: 120,
      pass: { enabled: false, ttlSec: 1200 },
      publicOrigin: '',
      exclude: ['ai_image', 'tts'],
      studioPointer: true,
      intake: { enabled: true, waitMs: 2500, detachOnLexiconHit: false, followThrough: true },
      menu: { enabled: true, maxIds: 3, minCjkChars: 3, minChars: 8 },
      failureRecovery: { enabled: true, muteTurns: 2, escalate: true },
    });
  });

  it('does not share its arrays with the default object', () => {
    const settings = normalizeCapabilitySettings({ exclude: ['tts'] });
    settings.exclude.push('ai_video');
    expect(DEFAULT_CAPABILITY_SETTINGS.exclude).toEqual([]);
    expect(normalizeConfig({}).capability.exclude).toEqual([]);
  });
});

describe('normalizeCapabilitySnapshot', () => {
  it('returns a usable empty snapshot for garbage', () => {
    for (const raw of [undefined, null, 'x', 3, [], {}]) {
      const snapshot = normalizeCapabilitySnapshot(raw);
      expect(snapshot.coverage).toEqual([]);
      expect(snapshot.detectedOrigin).toBeNull();
      expect(snapshot.days).toBe(7);
      expect(snapshot.warnings).toEqual([]);
      expect(snapshot.settings).toEqual(DEFAULT_CAPABILITY_SETTINGS);
      expect(snapshot.bySource).toEqual({
        lexicon: 0,
        reflection: 0,
        gap: 0,
        sticky: 0,
        intake: 0,
        menu: 0,
      });
      expect(snapshot.executors.counts).toEqual({ shell: 0, script: 0, get_only: 0, none: 0 });
      expect(snapshot.executors.unclassified).toEqual([]);
      expect(snapshot.counters).toEqual({ noExecutor: 0, noOrigin: 0, needInvalid: 0, passFailed: 0 });
    }
  });

  it('drops unknown rows, warnings and tool names, and clamps counts to whole numbers', () => {
    const snapshot = normalizeCapabilitySnapshot({
      days: 12,
      detectedOrigin: '',
      coverage: [
        { id: 'tts', readiness: 'melting', tierGrants: { basic: 'yes', premium: true }, hints: -4, followed: '7', unmet: 2.9 },
        { id: 'teleport', readiness: 'ready' },
        'junk',
        null,
      ],
      bySource: { lexicon: 5, gap: 'x', other: 9 },
      executors: { counts: { shell: 2, none: -1 }, unclassified: [{ name: ' mcp_tool ', count: 3 }, { name: '', count: 9 }, 5] },
      counters: { noExecutor: 1, passFailed: Number.POSITIVE_INFINITY },
      warnings: ['origin_http', 'made_up', 7, 'nothing_ready'],
    });
    expect(snapshot.days).toBe(7);
    expect(snapshot.detectedOrigin).toBeNull();
    expect(snapshot.coverage).toEqual([
      {
        id: 'tts',
        readiness: 'off',
        tierGrants: { basic: false, standard: false, premium: true },
        hintEligible: false,
        hints: 0,
        followed: 0,
        unmet: 2,
      },
    ]);
    expect(snapshot.bySource).toEqual({
      lexicon: 5,
      reflection: 0,
      gap: 0,
      sticky: 0,
      intake: 0,
      menu: 0,
    });
    expect(snapshot.executors.counts).toEqual({ shell: 2, script: 0, get_only: 0, none: 0 });
    expect(snapshot.executors.unclassified).toEqual([{ name: 'mcp_tool', count: 3 }]);
    expect(snapshot.counters).toEqual({ noExecutor: 1, noOrigin: 0, needInvalid: 0, passFailed: 0 });
    expect(snapshot.warnings).toEqual(['origin_http', 'nothing_ready']);
  });

  it('keeps a well-formed snapshot unchanged', () => {
    const snapshot = snapshotFixture({
      detectedOrigin: 'http://localhost:3000',
      warnings: ['origin_loopback', 'no_fast_model'],
      coverage: CAPABILITY_IDS.map((id, index) => ({
        id,
        readiness: 'ready' as const,
        tierGrants: { basic: index % 2 === 0, standard: true, premium: true },
        hintEligible: true,
        hints: index,
        followed: 0,
        unmet: 0,
      })),
    });
    expect(normalizeCapabilitySnapshot(JSON.parse(JSON.stringify(snapshot)))).toEqual(snapshot);
  });
});

describe('normalizeCapabilityDryRun', () => {
  it('reads "nothing would be sent" for garbage', () => {
    for (const raw of [undefined, null, 'x', [], {}]) {
      expect(normalizeCapabilityDryRun(raw)).toEqual({
        hits: [],
        executor: 'none',
        usable: [],
        unmet: [],
        mode: 'none',
        envelope: null,
        units: 0,
        reasons: [],
        chain: [],
        menu: { wouldShow: false, reason: null, ids: [] },
      });
    }
  });

  it('drops unknown ids and modes and keeps the rest', () => {
    const result = normalizeCapabilityDryRun({
      hits: [{ id: 'tts', rule: 'en.tts.speak' }, { id: 'bogus', rule: 'x' }, 4],
      executor: 'telepathy',
      usable: ['tts', 'bogus'],
      unmet: 'tts',
      mode: 'banner',
      envelope: '',
      units: -3,
      reasons: ['no_intent', 4, null],
    });
    expect(result).toEqual({
      hits: [{ id: 'tts', rule: 'en.tts.speak' }],
      executor: 'none',
      usable: ['tts'],
      unmet: [],
      mode: 'none',
      envelope: null,
      units: 0,
      reasons: ['no_intent'],
      chain: [],
      menu: { wouldShow: false, reason: null, ids: [] },
    });
  });

  it('keeps a well-formed answer unchanged', () => {
    const result = dryRunFixture({ unmet: ['ai_video'], reasons: ['capability_unmet'] });
    expect(normalizeCapabilityDryRun(JSON.parse(JSON.stringify(result)))).toEqual(result);
  });
});
