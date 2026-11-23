/**
 * Contract parity of the capability-awareness console with the REAL admin handlers.
 *
 * The console mirrors the server's DTOs by hand (it never imports `@/lib/**` at run time). Two
 * guards keep the mirror honest: a type-level check that the UI types and the server types
 * accept each other, and a run against the real route handlers on a seeded in-memory database,
 * where what the typed client returns must equal the handler's raw JSON field for field - a
 * field renamed, dropped or invented on one side only fails here instead of blanking the tab.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  fetchCapabilitySnapshot,
  patchAgentConfig,
  runCapabilityDryRun,
} from '@/components/console/api';
import {
  normalizeCapabilityDryRun,
  normalizeCapabilitySnapshot,
} from '@/components/console/api/intelligence-capability';
import type { PreviewCapability } from '@/components/console/agent/agent-types';
import {
  CHAIN_STEP_IDS,
  DEFAULT_CAPABILITY_SETTINGS,
  type CapabilityDryRunRequest,
  type CapabilityDryRunResult,
  type CapabilitySettings,
  type CapabilitySnapshot,
} from '@/components/console/intelligence/capability/capability-types';
import { DRY_RUN_EXAMPLES } from '@/components/console/intelligence/capability/capability-view';
import type { CapabilityAdminSnapshot } from '@/lib/agent/capability/admin';
import type { CapabilityDryRunDto, CapabilityDryRunRequest as ServerDryRunRequest } from '@/lib/agent/capability/dry-run';
import { DEFAULT_AGENT_CONFIG, type CapabilityConfig } from '@/lib/agent/config';
import type { ClientAgentStatusDto, PreviewDto, PrefsDto } from '@/lib/agent/dto';
import { installCapabilityHarness, type CapabilityHarness } from '../capabilities/support/capability-harness';

/** Both directions must hold: the mirror neither lacks a field nor invents one. */
type Mutual<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;
function assertTrue<T extends true>(): T | undefined {
  return undefined;
}

assertTrue<Mutual<CapabilitySettings, CapabilityConfig>>();
assertTrue<Mutual<CapabilitySnapshot, CapabilityAdminSnapshot>>();
assertTrue<Mutual<CapabilityDryRunResult, CapabilityDryRunDto>>();
assertTrue<Mutual<CapabilityDryRunRequest, ServerDryRunRequest>>();
assertTrue<Mutual<PreviewCapability | null, PreviewDto['manifest']['capability']>>();
assertTrue<Mutual<boolean, PrefsDto['capabilityHints']>>();
assertTrue<Mutual<keyof ClientAgentStatusDto['capability'], 'enabled' | 'active' | 'sources' | 'pass'>>();

let harness: CapabilityHarness;

beforeEach(() => {
  harness = installCapabilityHarness();
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

async function rawData(method: string, path: string, body?: unknown): Promise<unknown> {
  const answer = await harness.raw(method, path, body);
  expect(answer.status, `${method} ${path}`).toBeLessThan(300);
  return (answer.json as { data: unknown }).data;
}

describe('the settings mirror', () => {
  it('starts from exactly the defaults the server starts from', () => {
    expect(DEFAULT_CAPABILITY_SETTINGS).toEqual(DEFAULT_AGENT_CONFIG.capability);
  });

  it('reads the stored settings the config view returns, field for field', async () => {
    const raw = (await rawData('GET', '/agent/config')) as { capability: unknown };
    const config = await patchAgentConfig({});
    expect(config.capability).toEqual(raw.capability);
    expect(Object.keys(config.capability).sort()).toEqual(Object.keys(DEFAULT_AGENT_CONFIG.capability).sort());
  });

  it('writes a partial patch and reads back what the server clamped', async () => {
    const saved = await patchAgentConfig({
      capability: { enabled: true, budgetUnits: 99_999, sources: { gap: false }, exclude: ['tts'] },
    });
    expect(saved.capability.enabled).toBe(true);
    expect(saved.capability.budgetUnits).toBe(4000);
    expect(saved.capability.sources).toEqual({
      lexicon: true,
      reflection: true,
      gap: false,
      intake: true,
    });
    expect(saved.capability.exclude).toEqual(['tts']);
    const raw = (await rawData('GET', '/agent/config')) as { capability: unknown };
    expect(saved.capability).toEqual(raw.capability);
  });

  it('is silently refused by the server for an origin with a path, which the form blocks first', async () => {
    const saved = await patchAgentConfig({ capability: { publicOrigin: 'https://router.example.com/api' } });
    expect(saved.capability.publicOrigin).toBe('');
  });
});

describe('the snapshot mirror', () => {
  it('equals the handler JSON, for both windows', async () => {
    for (const days of [7, 30] as const) {
      const raw = await rawData('GET', `/agent/capability?days=${days}`);
      const snapshot = await fetchCapabilitySnapshot(days);
      expect(snapshot).toEqual(raw);
      expect(snapshot.days).toBe(days);
    }
  });

  it('lists the same field names at every level', async () => {
    const raw = (await rawData('GET', '/agent/capability?days=7')) as Record<string, any>;
    const mirrored = normalizeCapabilitySnapshot(raw);
    expect(Object.keys(mirrored).sort()).toEqual(Object.keys(raw).sort());
    expect(Object.keys(mirrored.settings).sort()).toEqual(Object.keys(raw.settings).sort());
    expect(Object.keys(mirrored.coverage[0] ?? {}).sort()).toEqual(Object.keys(raw.coverage[0]).sort());
    expect(Object.keys(mirrored.executors).sort()).toEqual(Object.keys(raw.executors).sort());
    expect(Object.keys(mirrored.executors.counts).sort()).toEqual(Object.keys(raw.executors.counts).sort());
    expect(Object.keys(mirrored.counters).sort()).toEqual(Object.keys(raw.counters).sort());
    expect(Object.keys(mirrored.bySource).sort()).toEqual(Object.keys(raw.bySource).sort());
    expect(mirrored.coverage.map((row) => row.id)).toEqual(raw.coverage.map((row: { id: string }) => row.id));
  });

  it('carries the triage block with the same field names as the handler', async () => {
    const raw = (await rawData('GET', '/agent/capability?days=7')) as Record<string, any>;
    const snapshot = await fetchCapabilitySnapshot(7);
    expect(Object.keys(snapshot.intake).sort()).toEqual(Object.keys(raw.intake).sort());
    expect(snapshot.intake).toEqual(raw.intake);
  });

  it('reports "nothing ready" on an empty database', async () => {
    const snapshot = await fetchCapabilitySnapshot(7);
    expect(snapshot.warnings).toContain('nothing_ready');
    expect(snapshot.coverage.every((row) => !row.hintEligible)).toBe(true);
  });
});

describe('the dry-run mirror', () => {
  const body = (text: string, toolNames: string[] = []): CapabilityDryRunRequest => ({
    text,
    toolNames,
    tier: 'basic',
    locale: 'en',
  });

  it('equals the handler JSON for a request that matches and for one that does not', async () => {
    for (const request of [body('Generate an image of a cat', ['Bash']), body('hello there')]) {
      const raw = await rawData('POST', '/agent/capability/dry-run', request);
      const result = await runCapabilityDryRun(request);
      expect(result).toEqual(raw);
      expect(Object.keys(result).sort()).toEqual(Object.keys(raw as object).sort());
    }
  });

  it('returns the fourteen gates in the order the console lists them, and no intake', async () => {
    const result = await runCapabilityDryRun({ ...body('draw a cat', ['Bash']), modelKey: 'gpt-5' });
    expect(result.chain.map((step) => step.id)).toEqual([...CHAIN_STEP_IDS]);
    expect(result.intake).toBeUndefined();
    const raw = (await rawData('POST', '/agent/capability/dry-run', body('draw a cat'))) as {
      chain: unknown[];
      intake?: unknown;
    };
    expect(raw.chain).toHaveLength(14);
    expect('intake' in raw).toBe(false);
  });

  it('is accepted by the server in the exact shape the form sends', async () => {
    const answer = await harness.raw('POST', '/agent/capability/dry-run', body('draw a cat', ['Bash']));
    expect(answer.status).toBe(200);
    const result = normalizeCapabilityDryRun((answer.json as { data: unknown }).data);
    expect(result.executor).toBe('shell');
  });

  it('behaves on the three example sentences the empty state offers', async () => {
    const outcomes: Record<string, number> = {};
    for (const example of DRY_RUN_EXAMPLES) {
      const result = await runCapabilityDryRun(body(example.text, ['Bash']));
      outcomes[example.id] = result.hits.length;
    }
    expect(outcomes.zh).toBeGreaterThan(0);
    expect(outcomes.en).toBeGreaterThan(0);
    expect(outcomes.negative).toBe(0);
  });
});
