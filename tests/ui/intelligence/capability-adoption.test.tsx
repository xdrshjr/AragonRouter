/**
 * The adoption card (AC-CA-21): hint and follow bars with an adoption percentage that only
 * shows once the sample is big enough, the source and executor distributions, the unclassified
 * tool table with its explanation, the four counters, the 7 / 30 day switch and the empty state.
 */

import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { CapabilityAdoptionCard } from '@/components/console/intelligence/capability/CapabilityAdoptionCard';
import { COUNTER_IDS, COUNTER_KEYS } from '@/components/console/intelligence/capability/capability-copy';
import {
  CAPABILITY_IDS,
  type CapabilitySnapshot,
  type CapabilityWindow,
} from '@/components/console/intelligence/capability/capability-types';
import { MIN_HINTS_FOR_RATE } from '@/components/console/intelligence/capability/capability-view';
import { en, renderZh } from '../support/i18n';
import { rowFixture, snapshotFixture } from './support/capability-fixtures';
import { danglingReferences, textOf } from './support/markup';

const NOOP = (): void => undefined;

function render(snapshot: CapabilitySnapshot, days: CapabilityWindow = 7): string {
  return renderToStaticMarkup(<CapabilityAdoptionCard snapshot={snapshot} days={days} onDays={NOOP} />);
}

const busy = snapshotFixture({
  coverage: [
    rowFixture({ id: 'ai_image', hints: 80, followed: 20, unmet: 1 }),
    rowFixture({ id: 'tts', hints: MIN_HINTS_FOR_RATE - 1, followed: 5 }),
    rowFixture({ id: 'ai_video', hints: 0, followed: 0, unmet: 4 }),
  ],
  bySource: { lexicon: 70, reflection: 20, gap: 10, sticky: 0, intake: 0, menu: 0 },
  executors: {
    counts: { shell: 60, script: 0, get_only: 25, none: 15 },
    unclassified: [{ name: 'mcp__ide__runTask', count: 12 }],
  },
  counters: { noExecutor: 4, noOrigin: 1, needInvalid: 2, passFailed: 0 },
});

describe('per capability bars', () => {
  it('shows the adoption percentage once the sample is large enough', () => {
    const html = render(busy);
    expect(html).toMatch(/data-adoption-rate="25"/);
    expect(textOf(html)).toContain(en('intelligence.capability.adoptionRate', { percent: 25 }));
  });

  it('shows "not enough data" instead of a percentage below the threshold', () => {
    const html = render(busy);
    const row = html.match(/data-adoption-row="tts"[\s\S]*?<\/li>/)?.[0] ?? '';
    expect(row).toContain('data-adoption-rate="none"');
    expect(textOf(row)).toContain(en('intelligence.capability.notEnoughData'));
    expect(textOf(row)).not.toContain('%');
    const zero = html.match(/data-adoption-row="ai_video"[\s\S]*?<\/li>/)?.[0] ?? '';
    expect(textOf(zero)).toContain(en('intelligence.capability.notEnoughData'));
  });

  it('draws a hints bar and a followed bar per capability, each named and valued for screen readers', () => {
    const html = render(busy);
    const row = html.match(/data-adoption-row="ai_image"[\s\S]*?<\/li>/)?.[0] ?? '';
    expect(row.match(/role="progressbar"/g)).toHaveLength(2);
    expect(row).toContain(`aria-label="${en('intelligence.capability.barHints', { name: en('media.cap.aiImage') })}"`);
    expect(row).toContain(`aria-label="${en('intelligence.capability.barFollowed', { name: en('media.cap.aiImage') })}"`);
    expect(row).toContain('aria-valuenow="80"');
    expect(row).toContain('aria-valuenow="20"');
    expect(textOf(row)).toContain(en('intelligence.capability.rowCounts', { hints: 80, followed: 20 }));
  });

  it('scales every bar to the busiest capability', () => {
    const html = render(busy);
    expect(html).toContain('width:100%');
    expect(html).toContain('width:25%');
  });
});

describe('distributions', () => {
  it('shows the source and executor shares in the window', () => {
    const html = render(busy);
    expect(html).toContain('data-distribution="lexicon"');
    expect(textOf(html)).toContain(en('intelligence.capability.countShare', { count: 70, share: 70 }));
    expect(textOf(html)).toContain(en('intelligence.capability.sourceLexicon'));
    expect(textOf(html)).toContain(en('intelligence.capability.executorShell'));
    expect(textOf(html)).toContain(en('intelligence.capability.countShare', { count: 25, share: 25 }));
  });

  it('lists the unclassified tool names with the reason they are shown', () => {
    const html = render(busy);
    expect(textOf(html)).toContain(en('intelligence.capability.unclassifiedHint'));
    expect(html).toContain('mcp__ide__runTask');
    expect(textOf(html)).toContain('12');
    expect(html).toContain('<table');
  });

  it('says so when every tool name was classified', () => {
    const html = render(snapshotFixture());
    expect(html).not.toContain('<table');
    expect(textOf(html)).toContain(en('intelligence.capability.unclassifiedNone'));
  });
});

describe('counters', () => {
  it('prints all four with a sentence on what each one counts', () => {
    const html = render(busy);
    expect(COUNTER_IDS).toEqual(['noExecutor', 'noOrigin', 'needInvalid', 'passFailed']);
    for (const id of COUNTER_IDS) {
      expect(html, id).toContain(`data-counter="${id}"`);
      expect(textOf(html), id).toContain(en(COUNTER_KEYS[id].label));
      expect(textOf(html), id).toContain(en(COUNTER_KEYS[id].hint));
    }
    const needInvalid = html.match(/data-counter="needInvalid"[\s\S]*?<\/div>/)?.[0] ?? '';
    expect(textOf(needInvalid)).toContain('2');
  });
});

describe('the window switch and the empty state', () => {
  it('offers 7 and 30 days as a tab list with the current one selected', () => {
    const seven = render(busy, 7);
    expect(seven).toContain('role="tablist"');
    expect(seven).toContain(`aria-label="${en('intelligence.capability.windowLabel')}"`);
    expect(seven).toMatch(/aria-selected="true"[^>]*>[^<]*7 days/);
    const thirty = render(busy, 30);
    expect(thirty).toMatch(/aria-selected="true"[^>]*>[^<]*30 days/);
  });

  it('shows an empty state, naming the window, when nothing was offered', () => {
    const html = render(snapshotFixture({ days: 30 }), 30);
    expect(textOf(html)).toContain(en('intelligence.capability.adoptionEmptyTitle'));
    expect(textOf(html)).toContain(en('intelligence.capability.adoptionEmptyBody', { days: 30 }));
    expect(html).not.toContain('data-adoption-row');
  });

  it('still prints the counters on an empty window', () => {
    expect(render(snapshotFixture())).toContain('data-counter="noOrigin"');
  });
});

describe('structure and language', () => {
  it('has one row per capability when there is traffic', () => {
    const all = snapshotFixture({ coverage: CAPABILITY_IDS.map((id) => rowFixture({ id, hints: 1 })) });
    expect(render(all).match(/data-adoption-row=/g)).toHaveLength(6);
  });

  it('keeps every reference resolvable and stacks the two distributions on narrow screens', () => {
    const html = render(busy);
    expect(danglingReferences(html)).toEqual([]);
    expect(html).toContain('md:grid-cols-2');
    expect(html).not.toMatch(/min-width:\s*\d{3,}px/);
  });

  it('is written in Chinese on a Chinese screen', () => {
    const html = renderZh(<CapabilityAdoptionCard snapshot={busy} days={7} onDays={NOOP} />);
    expect(html).toContain('采纳与来源');
    expect(html).toContain('样本不足');
    expect(html).toContain('用于扩充执行器表');
  });
});
