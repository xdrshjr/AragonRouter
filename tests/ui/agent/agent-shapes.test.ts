/**
 * The defensive readers of `/api/me/agent/**`: a field that drifted degrades to a default, an
 * id that is missing is a protocol fault (a row nobody could open).
 */

import { describe, expect, it } from 'vitest';
import { ApiError } from '@/components/console/api';
import {
  normalizeGene,
  normalizeGeneListItem,
  normalizeImportResult,
  normalizeInbox,
  normalizeMemory,
  normalizeOverview,
  normalizePrefs,
  normalizePreview,
  normalizeRun,
} from '@/components/console/api/agent-shapes';

describe('genes', () => {
  it('reads a full gene', () => {
    const gene = normalizeGene({
      id: 'gn_1',
      name: 'Commit style',
      type: 'skill',
      status: 'candidate',
      trust: 'agent',
      body: 'Steps:\nDone when:',
      scope: { kind: 'key', keyId: 'k1', keyName: 'ci' },
      stats: { served: 3, helped: 1 },
      probationUntil: 99,
      signal: 'recovery',
    });
    expect(gene).toMatchObject({
      id: 'gn_1',
      type: 'skill',
      status: 'candidate',
      trust: 'agent',
      scope: { kind: 'key', keyId: 'k1', keyName: 'ci' },
      probationUntil: 99,
      signal: 'recovery',
    });
    expect(gene.stats.served).toBe(3);
    expect(gene.stats.misleading).toBe(0);
  });

  it('degrades unknown enumerations to safe defaults', () => {
    const row = normalizeGeneListItem({ id: 'gn_2', status: 'weird', type: 'nope', tags: ['a', 7] });
    expect(row.status).toBe('published');
    expect(row.type).toBe('knowledge');
    expect(row.tags).toEqual(['a']);
  });

  it('refuses a row without an id', () => {
    expect(() => normalizeGeneListItem({ name: 'x' })).toThrow(ApiError);
    expect(() => normalizeGeneListItem(null)).toThrow(ApiError);
  });
});

describe('memories, inbox and activity', () => {
  it('reads a memory and defaults the load to auto', () => {
    const memory = normalizeMemory({ id: 'mem_1', title: 'pnpm', body: 'Use pnpm', load: 'bogus' });
    expect(memory.load).toBe('auto');
    expect(memory.enabled).toBe(true);
  });

  it('reads the inbox and counts items when total is missing', () => {
    const inbox = normalizeInbox({
      items: [{ kind: 'memory', id: 'mem_1', name: 'x', preview: 'p', signal: 'periodic' }],
    });
    expect(inbox.total).toBe(1);
    expect(inbox.items[0]).toMatchObject({ kind: 'memory', signal: 'periodic', geneType: null });
  });

  it('keeps the detail object of a run and tolerates a junk status', () => {
    const run = normalizeRun({ id: 'r1', kind: 'reflection', status: 'zzz', detail: { advice: 'x' }, at: 5 });
    expect(run.status).toBe('ok');
    expect(run.detail).toEqual({ advice: 'x' });
    expect(() => normalizeRun({ kind: 'inject' })).toThrow(ApiError);
  });
});

describe('prefs, overview, preview, import', () => {
  it('reads prefs with reveal timestamps given as objects or numbers', () => {
    const prefs = normalizePrefs({
      onboarded: true,
      effective: { geneLearning: 'auto', memoryLearning: 'off' },
      fast: { label: 'haiku', providerName: 'Anthropic' },
      reveals: [{ at: 5 }, 7, { nope: 1 }],
    });
    expect(prefs.reveals).toEqual([5, 7]);
    expect(prefs.fast).toEqual({ label: 'haiku', providerName: 'Anthropic' });
    expect(prefs.effective.geneLearning).toBe('auto');
    expect(prefs.layerOn).toBe(true);
  });

  it('treats an empty payload as the quiet defaults', () => {
    const overview = normalizeOverview({});
    expect(overview.counts.genes.published).toBe(0);
    expect(overview.enabledModels).toEqual([]);
    expect(normalizePrefs({}).fast).toBeNull();
  });

  it('reads a preview manifest and the skipped plan', () => {
    const preview = normalizePreview({
      plan: { features: { gene: true }, skipped: { memory: 'user_off', bad: 3 } },
      block: '<aragon_agent/>',
      manifest: {
        genes: [{ id: 'g', name: 'n', score: 0.5, tier: 2 }],
        memories: [{ id: 'm', title: 't', pinned: true }],
        units: 10,
        budgetUnits: 3200,
      },
      degraded: [{ id: 'g', kind: 'gene', reason: 'budget' }],
    });
    expect(preview.plan.skipped).toEqual({ memory: 'user_off' });
    expect(preview.manifest.genes[0]?.tier).toBe(2);
    expect(preview.manifest.memories[0]?.pinned).toBe(true);
    expect(preview.plan.features.gene).toBe(true);
    expect(preview.plan.features.reflection).toBe(false);
  });

  it('reads an import result', () => {
    expect(
      normalizeImportResult({ created: 2, skipped: 1, errors: [{ index: 3, code: 'AGENT_VALIDATION' }] }),
    ).toEqual({ created: 2, skipped: 1, errors: [{ index: 3, code: 'AGENT_VALIDATION' }] });
  });
});
