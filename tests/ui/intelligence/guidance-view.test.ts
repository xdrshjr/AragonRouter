/**
 * Pure helpers of the organization guidance tab and its wire readers (spec P3-5.7, P3-6, P3-7).
 */

import { describe, expect, it } from 'vitest';
import { ApiError } from '@/components/console/api';
import {
  normalizeDryRun,
  normalizeGuidanceItem,
  normalizeGuidanceList,
  normalizeImport,
  normalizeMemberGuidance,
} from '@/components/console/api/guidance';
import {
  GUIDANCE_LIMITS,
  type GuidanceItem,
} from '@/components/console/intelligence/guidance-types';
import {
  draftOfItem,
  emptyDraft,
  entryUnits,
  fieldErrorOf,
  filterGuidance,
  filterModelIds,
  guidanceUnits,
  inputOfDraft,
  isDraftComplete,
  neverDelivered,
  previewGuidancePack,
  scopeChips,
  toggleModel,
} from '@/components/console/intelligence/guidance-view';
import { patchOf } from '@/components/console/intelligence/GuidanceSettingsCard';
import { DEFAULT_CONFIG_VIEW } from '@/components/console/intelligence/intelligence-types';
import {
  TAB_IDS,
  diffConfig,
  poolWarning,
  readTabFromSearch,
  tabSearch,
} from '@/components/console/intelligence/intelligence-view';

function item(patch: Partial<GuidanceItem> = {}): GuidanceItem {
  return {
    id: 'og_aaaaaaaa',
    title: 'Commit style',
    body: 'Use the imperative mood.',
    tags: ['git'],
    models: null,
    tiers: null,
    always: false,
    enabled: true,
    servedCount: 0,
    revision: 1,
    units: 36,
    fits: true,
    createdAt: 1,
    updatedAt: 1,
    ...patch,
  };
}

describe('tabs (AC-96)', () => {
  it('has nine tabs, with capability awareness right after the guidance one', () => {
    expect(TAB_IDS).toHaveLength(9);
    expect(TAB_IDS).toContain('guidance');
    expect(TAB_IDS[TAB_IDS.indexOf('guidance') + 1]).toBe('capability');
    expect(readTabFromSearch(tabSearch('guidance'))).toBe('guidance');
    expect(tabSearch('guidance')).toBe('?tab=guidance');
  });
});

describe('the pool sum warning (AC-96, RV3-2)', () => {
  const config = { ...DEFAULT_CONFIG_VIEW, guidance: { enabled: true, budgetUnits: 800, retrieveTopK: 2 } };

  it('warns at 1200 + 1600 + 800 > 3200 and suggests the sum plus room for a review', () => {
    expect(poolWarning(config)).toEqual({ sum: 3600, total: 3200, suggestedTotal: 4000 });
  });

  it('stays silent while guidance is off or when everything fits', () => {
    expect(poolWarning({ ...config, guidance: { ...config.guidance, enabled: false } })).toBeNull();
    expect(poolWarning({ ...config, inject: { ...config.inject, totalBudgetUnits: 3600 } })).toBeNull();
  });

  it('never suggests more than the cap of the total budget', () => {
    const big = { ...config, guidance: { ...config.guidance, budgetUnits: 2000 }, gene: { ...config.gene, contextBudgetUnits: 4000 }, memory: { ...config.memory, contextBudgetUnits: 3000 } };
    expect(poolWarning(big)?.suggestedTotal).toBe(8000);
  });

  it('builds a patch of only what changed, and the shared diff knows the new section', () => {
    const draft = { enabled: true, budgetUnits: 800, retrieveTopK: 2, totalBudgetUnits: 4000 };
    expect(patchOf(draft, DEFAULT_CONFIG_VIEW)).toEqual({
      guidance: { enabled: true },
      inject: { totalBudgetUnits: 4000 },
    });
    expect(patchOf({ ...draft, enabled: false, totalBudgetUnits: 3200 }, DEFAULT_CONFIG_VIEW)).toEqual({});
    expect(diffConfig(config, DEFAULT_CONFIG_VIEW)).toEqual({ guidance: { enabled: true } });
  });
});

describe('units and the draft (AC-96, RV3-16)', () => {
  it('counts ASCII as 1 and everything else as 2, like the server', () => {
    expect(guidanceUnits('abc')).toBe(3);
    expect(guidanceUnits('中文')).toBe(4);
    expect(entryUnits(' ab ', ' c文 ')).toBe(5);
  });

  it('flags an entry that is larger than the whole sub-budget', () => {
    expect(neverDelivered(801, 800)).toBe(true);
    expect(neverDelivered(800, 800)).toBe(false);
  });

  it('sends empty scopes as null and trims the texts', () => {
    const draft = { ...emptyDraft(), title: ' T ', body: ' B ', tagsText: 'a, b,, ', always: true };
    expect(inputOfDraft(draft)).toEqual({
      title: 'T', body: 'B', tags: ['a', 'b'], models: null, tiers: null, always: true, enabled: false,
    });
    expect(inputOfDraft({ ...draft, tiers: ['basic', 'standard', 'premium'] }).tiers).toBeNull();
    expect(inputOfDraft({ ...draft, tiers: ['premium'], models: ['m'] })).toMatchObject({ tiers: ['premium'], models: ['m'] });
  });

  it('is complete only with both texts inside the character limits', () => {
    expect(isDraftComplete(emptyDraft())).toBe(false);
    expect(isDraftComplete({ ...emptyDraft(), title: 't', body: 'b' })).toBe(true);
    expect(isDraftComplete({ ...emptyDraft(), title: 't', body: 'b'.repeat(GUIDANCE_LIMITS.bodyMax + 1) })).toBe(false);
  });

  it('round-trips an entry through its draft', () => {
    const source = item({ models: ['gpt-x'], tiers: ['basic'], always: true });
    expect(inputOfDraft(draftOfItem(source))).toMatchObject({
      title: source.title, models: ['gpt-x'], tiers: ['basic'], always: true, enabled: true,
    });
  });
});

describe('the list and the model picker', () => {
  it('shows drafts only on request', () => {
    const rows = [item(), item({ id: 'og_bbbbbbbb', enabled: false })];
    expect(filterGuidance(rows, 'all')).toHaveLength(2);
    expect(filterGuidance(rows, 'drafts').map((row) => row.id)).toEqual(['og_bbbbbbbb']);
  });

  it('turns a scope into chips, "everyone" being null', () => {
    expect(scopeChips(null)).toBeNull();
    expect(scopeChips(['a', 'b', 'c', 'd'])).toEqual({ shown: ['a', 'b'], more: 2 });
  });

  it('filters model ids case-insensitively, keeping selected strays listed and toggling by name', () => {
    expect(filterModelIds(['Claude-A', 'gpt-x'], [], 'claude')).toEqual(['Claude-A']);
    expect(filterModelIds(['gpt-x'], ['gone-model'], '')).toEqual(['gone-model', 'gpt-x']);
    expect(toggleModel(['claude-a'], 'Claude-A')).toEqual([]);
    expect(toggleModel([], 'gpt-x')).toEqual(['gpt-x']);
  });
});

describe('what a refused write names (AC-91)', () => {
  it('reads the field, never any text', () => {
    const secret = new ApiError('refused', 422, 'http', { code: 'AGENT_SECRET_DETECTED', details: { path: 'body' } });
    expect(fieldErrorOf(secret)).toEqual({ kind: 'secret', field: 'body' });
    const invalid = new ApiError('bad', 400, 'http', { code: 'AGENT_VALIDATION', details: { path: 'title' } });
    expect(fieldErrorOf(invalid)).toEqual({ kind: 'validation', field: 'title' });
    expect(fieldErrorOf(new Error('x'))).toEqual({ kind: 'other', field: null });
  });
});

describe('import preview (AC-92)', () => {
  const pack = (items: unknown[]): string => JSON.stringify({ format: 'aragon-guidance', version: 1, items });

  it('counts the drafts that will be created', () => {
    const preview = previewGuidancePack(pack([{ title: 'a', body: 'b' }, { title: 'c', body: 'd' }]));
    expect(preview).toMatchObject({ ok: true, count: 2 });
  });

  it('names the problem of a bad file before anything is sent', () => {
    expect(previewGuidancePack('   ')).toEqual({ ok: false, problem: 'empty' });
    expect(previewGuidancePack('{nope')).toEqual({ ok: false, problem: 'not_json' });
    expect(previewGuidancePack(JSON.stringify({ format: 'aragon-genes', genes: [] }))).toEqual({ ok: false, problem: 'not_pack' });
    const many = Array.from({ length: GUIDANCE_LIMITS.importMaxItems + 1 }, () => ({ title: 't', body: 'b' }));
    expect(previewGuidancePack(pack(many))).toEqual({ ok: false, problem: 'too_many' });
    expect(previewGuidancePack(pack([{ title: 't', body: 'x'.repeat(GUIDANCE_LIMITS.importMaxBytes) }]))).toEqual({
      ok: false, problem: 'too_large',
    });
  });
});

describe('wire readers', () => {
  it('reads the list with its settings and tolerates drift', () => {
    const list = normalizeGuidanceList({
      items: [{ id: 'og_1', title: 'T', body: 'B', tags: ['a', 3], models: ['m'], tiers: ['basic', 'gold'], always: true, units: 9, fits: false }],
      cap: 100,
      config: { enabled: true, budgetUnits: 500, retrieveTopK: 1 },
      poolWarning: { sum: 10, total: 5 },
    });
    expect(list.items[0]).toMatchObject({ tags: ['a'], models: ['m'], tiers: ['basic'], always: true, fits: false, units: 9 });
    expect(list.config).toEqual({ enabled: true, budgetUnits: 500, retrieveTopK: 1 });
    expect(list.poolWarning).toEqual({ sum: 10, total: 5 });
    expect(normalizeGuidanceList({}).items).toEqual([]);
    expect(() => normalizeGuidanceItem({ title: 'no id' })).toThrow();
  });

  it('reads a dry run, an import result and the member list', () => {
    const dry = normalizeDryRun({
      enabled: false,
      picks: [{ id: 'og_1', title: 'T', always: true, score: 1, units: 5 }],
      excluded: [{ id: 'og_2', title: 'U', reason: 'budget' }, { id: 'og_3', title: 'V', reason: 'weird' }],
      block: '<aragon_agent>', units: 5, budgetUnits: 800,
    });
    expect(dry.excluded.map((entry) => entry.reason)).toEqual(['budget', 'not_relevant']);
    expect(dry.block).toBe('<aragon_agent>');
    expect(normalizeImport({ created: 2, duplicate: 1, rejected: [{ index: 3, reason: 'secret' }] })).toEqual({
      created: 2, duplicate: 1, rejected: [{ index: 3, reason: 'secret' }],
    });
    const member = normalizeMemberGuidance({
      applies: true,
      items: [{ id: 'og_1', title: 'T', body: 'B', always: false, modelNames: 'all' }, { id: 'og_2', title: 'U', body: 'C', modelNames: ['m'] }],
    });
    expect(member.items.map((entry) => entry.modelNames)).toEqual(['all', ['m']]);
    expect(member.applies).toBe(true);
  });
});
