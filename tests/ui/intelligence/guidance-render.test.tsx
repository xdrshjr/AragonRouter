/**
 * Static renders of the organization guidance tab parts (AC-96, AC-98): the table with its
 * "never delivered" state, the drawer counters, the dry-run result, the import result and the
 * settings card, plus the copy guards of the new keys.
 */

import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { DryRunResultView } from '@/components/console/intelligence/GuidanceDryRun';
import { GuidanceCounters } from '@/components/console/intelligence/GuidanceDrawer';
import { GuidanceModelPicker } from '@/components/console/intelligence/GuidanceModelPicker';
import { GuidanceSettingsCard } from '@/components/console/intelligence/GuidanceSettingsCard';
import { GuidanceTable } from '@/components/console/intelligence/GuidanceTable';
import { ImportSummary } from '@/components/console/intelligence/GuidanceTransfer';
import {
  DRY_RUN_TIER_KEYS,
  EXCLUDED_REASON_KEYS,
  IMPORT_REJECT_KEYS,
  PACK_PROBLEM_KEYS,
} from '@/components/console/intelligence/intelligence-copy';
import {
  DRY_RUN_TIERS,
  EXCLUDED_REASONS,
  type DryRunResult,
  type GuidanceItem,
} from '@/components/console/intelligence/guidance-types';
import { emptyDraft } from '@/components/console/intelligence/guidance-view';
import { DEFAULT_CONFIG_VIEW } from '@/components/console/intelligence/intelligence-types';
import { intelligence as enIntelligence } from '@/i18n/messages/en/intelligence';
import { en } from '../support/i18n';

const NOOP = (): void => undefined;
const text = (html: string): string => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');

function item(patch: Partial<GuidanceItem> = {}): GuidanceItem {
  return {
    id: 'og_aaaaaaaa', title: 'Commit style', body: 'Use the imperative mood.', tags: [],
    models: null, tiers: null, always: false, enabled: true, servedCount: 4, revision: 1,
    units: 36, fits: true, createdAt: 1, updatedAt: 1, ...patch,
  };
}

describe('guidance table (AC-96)', () => {
  const render = (items: GuidanceItem[], budgetUnits = 800) =>
    renderToStaticMarkup(
      <GuidanceTable items={items} budgetUnits={budgetUnits} pending={new Set()} onOpen={NOOP} onToggle={NOOP} />,
    );

  it('shows title, scope, units against the budget, delivery count and a named switch', () => {
    const html = render([item({ models: ['claude-test'], tiers: ['premium'], always: true })]);
    expect(html).toContain(`aria-label="${en('intelligence.guidance.rowAria', { title: 'Commit style' })}"`);
    expect(html).toContain(`aria-label="${en('intelligence.guidance.enableAria', { title: 'Commit style' })}"`);
    expect(text(html)).toContain('claude-test');
    expect(text(html)).toContain(en('intelligence.tier.premium'));
    expect(text(html)).toContain(en('intelligence.guidance.always'));
    expect(text(html)).toContain(en('intelligence.guidance.unitsOf', { units: 36, budget: 800 }));
    expect(html).not.toContain('data-never-delivered');
  });

  it('says "everyone" for an empty scope and marks drafts', () => {
    const html = render([item({ enabled: false })]);
    expect(text(html)).toContain(en('intelligence.guidance.allModels'));
    expect(text(html)).toContain(en('intelligence.guidance.allTiers'));
    expect(text(html)).toContain(en('intelligence.guidance.draft'));
  });

  it('turns an entry larger than the budget red and says it will never be delivered', () => {
    const html = render([item({ units: 900 })], 800);
    expect(html).toContain('data-never-delivered="true"');
    expect(html).toContain('text-danger');
    expect(text(html)).toContain(en('intelligence.guidance.neverDelivered'));
    expect(render([item({ units: 900 })], 2000)).not.toContain('data-never-delivered');
  });

  it('folds long scopes into a "more" chip', () => {
    const html = render([item({ models: ['a', 'b', 'c', 'd'] })]);
    expect(text(html)).toContain(en('intelligence.guidance.moreChips', { count: 2 }));
  });
});

describe('drawer counters (AC-96, RV3-16)', () => {
  const render = (body: string, budgetUnits: number) =>
    renderToStaticMarkup(<GuidanceCounters draft={{ ...emptyDraft(), title: 'T', body }} budgetUnits={budgetUnits} />);

  it('counts characters and units and stays quiet inside the budget', () => {
    const html = render('abcdef', 100);
    expect(text(html)).toContain(en('intelligence.guidance.chars', { count: 6, max: 800 }));
    expect(text(html)).toContain(en('intelligence.guidance.unitsCounter', { units: 7, budget: 100 }));
    expect(html).not.toContain('role="alert"');
  });

  it('turns red as soon as the current budget is crossed, before anything is saved', () => {
    const html = render('中'.repeat(60), 100);
    expect(html).toContain('role="alert"');
    expect(text(html)).toContain(en('intelligence.guidance.neverNote'));
    expect(html).toMatch(/data-counter="units"[^>]*text-danger/);
  });
});

describe('model picker', () => {
  it('lists models as named checkboxes and counts the selection', () => {
    const html = renderToStaticMarkup(
      <GuidanceModelPicker ids={['claude-a', 'gpt-x']} value={['gpt-x']} onChange={NOOP} />,
    );
    expect(html).toContain('aria-label="claude-a"');
    expect(text(html)).toContain(en('intelligence.guidance.modelsSelected', { count: 1 }));
    expect(html).toContain('type="search"');
  });
});

describe('dry-run result (AC-89)', () => {
  const result: DryRunResult = {
    enabled: true,
    picks: [{ id: 'og_1', title: 'Terms', always: true, score: 1, units: 20 }],
    excluded: EXCLUDED_REASONS.map((reason) => ({ id: `og_${reason}`, title: `Entry ${reason}`, reason })),
    block: '<aragon_agent v="v1-2026-11+org">\n<org_guidance>\n- [og_1] Terms: x\n</org_guidance>\n</aragon_agent>',
    units: 20,
    budgetUnits: 800,
  };

  it('splits delivered from not delivered and gives every reason its sentence', () => {
    const html = renderToStaticMarkup(<DryRunResultView result={result} tier="basic" />);
    expect(html).toContain('data-dry-run="delivered"');
    expect(html).toContain('data-dry-run="excluded"');
    for (const reason of EXCLUDED_REASONS) {
      expect(html).toContain(`data-reason="${reason}"`);
      expect(text(html)).toContain(en(EXCLUDED_REASON_KEYS[reason]));
    }
    expect(text(html)).toContain(en('intelligence.guidance.upperBound'));
  });

  it('keeps the envelope collapsed and offers a copy button', () => {
    const html = renderToStaticMarkup(<DryRunResultView result={result} tier="basic" />);
    expect(html).toMatch(/<details(?![^>]*\bopen\b)/);
    expect(html).toContain('org_guidance');
    expect(text(html)).toContain(en('intelligence.guidance.blockCopy'));
  });

  it('adds the administrator note for the admin tier and the off note while delivery is off', () => {
    const admin = renderToStaticMarkup(<DryRunResultView result={result} tier="admin" />);
    expect(text(admin)).toContain(en('intelligence.guidance.adminNote'));
    const off = renderToStaticMarkup(<DryRunResultView result={{ ...result, enabled: false }} tier="basic" />);
    expect(text(off)).toContain(en('intelligence.guidance.offNote'));
    expect(text(renderToStaticMarkup(<DryRunResultView result={result} tier="basic" />))).not.toContain(
      en('intelligence.guidance.adminNote'),
    );
  });

  it('says so when nothing is delivered or nothing is left out', () => {
    const html = renderToStaticMarkup(
      <DryRunResultView result={{ ...result, picks: [], excluded: [], block: null }} tier="basic" />,
    );
    expect(text(html)).toContain(en('intelligence.guidance.noneDelivered'));
    expect(text(html)).toContain(en('intelligence.guidance.noneExcluded'));
    expect(html).not.toContain('<details');
  });
});

describe('import result (AC-92)', () => {
  it('reports counts, the draft reminder and refused entries by position', () => {
    const html = renderToStaticMarkup(
      <ImportSummary result={{ created: 2, duplicate: 1, rejected: [{ index: 0, reason: 'secret' }] }} />,
    );
    expect(text(html)).toContain(en('intelligence.guidance.importDone', { created: 2, duplicate: 1, rejected: 1 }));
    expect(text(html)).toContain(en('intelligence.guidance.importedHint'));
    expect(text(html)).toContain(
      en('intelligence.guidance.rejectedLine', { index: 1, reason: en('intelligence.guidance.rejectSecret') }),
    );
  });

  it('does not tell anyone to review drafts when none were created', () => {
    const html = renderToStaticMarkup(<ImportSummary result={{ created: 0, duplicate: 3, rejected: [] }} />);
    expect(text(html)).not.toContain(en('intelligence.guidance.importedHint'));
  });
});

describe('settings card (AC-96)', () => {
  const render = (enabled: boolean, total = 3200) =>
    renderToStaticMarkup(
      <GuidanceSettingsCard
        config={{
          ...DEFAULT_CONFIG_VIEW,
          guidance: { enabled, budgetUnits: 800, retrieveTopK: 2 },
          inject: { ...DEFAULT_CONFIG_VIEW.inject, totalBudgetUnits: total },
        }}
        onSave={async () => null}
        onSaved={NOOP}
      />,
    );

  it('opens with the zero-effect sentence and the delivery switch', () => {
    const html = render(false);
    expect(text(html)).toContain(en('intelligence.guidance.zeroEffect'));
    expect(html).toContain(`title="${en('intelligence.guidance.enabledAria')}"`);
    expect(html).toContain('role="switch"');
    expect(html).not.toContain('role="note"');
  });

  it('warns about the pools only while enabled, with a suggestion that is a button, not a save', () => {
    const html = render(true);
    expect(text(html)).toContain(en('intelligence.guidance.poolWarning', { sum: 3600, total: 3200 }));
    expect(text(html)).toContain(en('intelligence.guidance.poolSuggest', { total: 4000 }));
    expect(render(true, 3600)).not.toContain('role="note"');
    // Nothing is dirty on first render: saving stays disabled until the operator edits.
    expect(html).toMatch(/<button[^>]*disabled[^>]*>[^<]*Save delivery settings/);
  });
});

describe('copy (AC-98)', () => {
  const GUIDANCE_KEYS = Object.keys(enIntelligence).filter((key) => key.startsWith('intelligence.guidance.'));

  it('covers every enum value of the dry run and the import', () => {
    expect(Object.keys(EXCLUDED_REASON_KEYS).sort()).toEqual([...EXCLUDED_REASONS].sort());
    expect(Object.keys(DRY_RUN_TIER_KEYS).sort()).toEqual([...DRY_RUN_TIERS].sort());
    expect(Object.keys(IMPORT_REJECT_KEYS).sort()).toEqual(['cap', 'invalid', 'secret']);
    expect(Object.keys(PACK_PROBLEM_KEYS)).toHaveLength(5);
  });

  it('keeps Han characters out of every English guidance string', () => {
    expect(GUIDANCE_KEYS.length).toBeGreaterThan(100);
    for (const key of GUIDANCE_KEYS) {
      expect(/[一-鿿]/.test(enIntelligence[key as keyof typeof enIntelligence]), key).toBe(false);
    }
  });

  it('keeps Han characters out of the new component sources', () => {
    const dir = 'src/components/console/intelligence';
    const files = readdirSync(dir)
      .filter((name) => name.startsWith('Guidance') || name.startsWith('guidance') || name === 'use-guidance.ts')
      .map((name) => join(dir, name));
    files.push('src/components/console/api/guidance.ts');
    expect(files.length).toBeGreaterThanOrEqual(10);
    for (const file of files) expect(/[一-鿿]/.test(readFileSync(file, 'utf8')), file).toBe(false);
  });
});
