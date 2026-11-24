/**
 * The tab as a whole (AC-CA-21): where it sits among the Intelligence tabs, and what it shows
 * while the read model loads, after it failed, and once it is there. The settings card does
 * not wait for the read model; the coverage and adoption cards do.
 */

import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import {
  CapabilityTabView,
  type SnapshotState,
} from '@/components/console/intelligence/capability/CapabilityTab';
import { TAB_KEYS } from '@/components/console/intelligence/intelligence-copy';
import { DEFAULT_CONFIG_VIEW } from '@/components/console/intelligence/intelligence-types';
import {
  TAB_IDS,
  readTabFromSearch,
  tabSearch,
} from '@/components/console/intelligence/intelligence-view';
import { en, renderZh } from '../support/i18n';
import {
  CHAIN_STEP_KEYS,
  MODE_KEYS,
  SOURCE_KEYS,
} from '@/components/console/intelligence/capability/capability-copy';
import { CapabilityDryRunResultView } from '@/components/console/intelligence/capability/CapabilityDryRunResult';
import {
  CAPABILITY_BOUNDS,
  CHAIN_STEP_IDS,
  DEFAULT_CAPABILITY_SETTINGS,
} from '@/components/console/intelligence/capability/capability-types';
import {
  dryRunFixture,
  rowFixture,
  settingsFixture,
  snapshotFixture,
} from './support/capability-fixtures';
import { danglingReferences, textOf } from './support/markup';

const NOOP = (): void => undefined;

function render(state: SnapshotState, days: 7 | 30 = 7): string {
  return renderToStaticMarkup(
    <CapabilityTabView
      config={{ ...DEFAULT_CONFIG_VIEW, capability: settingsFixture({ enabled: true }) }}
      state={state}
      days={days}
      onDays={NOOP}
      onRetry={NOOP}
      onSave={vi.fn()}
      onGoToFastModel={NOOP}
      onGoTab={NOOP}
    />,
  );
}

const LOADING: SnapshotState = { snapshot: null, isRefreshing: true, error: null };

describe('registration', () => {
  it('puts the tab right after the guidance tab, with its own slug and label', () => {
    expect(TAB_IDS[TAB_IDS.indexOf('guidance') + 1]).toBe('capability');
    expect(readTabFromSearch(tabSearch('capability'))).toBe('capability');
    expect(tabSearch('capability')).toBe('?tab=capability');
    expect(en(TAB_KEYS.capability)).toBe('Capability awareness');
  });
});

describe('loading', () => {
  it('shows the settings and the dry run at once, and a spinner where data is still coming', () => {
    const html = render(LOADING);
    expect(textOf(html)).toContain(en('intelligence.capability.settingsTitle'));
    expect(textOf(html)).toContain(en('intelligence.capability.dryRunTitle'));
    expect(textOf(html)).not.toContain(en('intelligence.capability.coverageTitle'));
    expect(textOf(html).split(en('common.state.loading'))).toHaveLength(3);
    expect(html).not.toContain('role="table"');
  });
});

describe('failure', () => {
  const failed: SnapshotState = { snapshot: null, isRefreshing: false, error: 'Network unreachable' };

  it('names the problem and offers a retry in both data cards, keeping the rest usable', () => {
    const html = render(failed);
    expect(textOf(html)).toContain(en('intelligence.capability.loadFailed'));
    expect(textOf(html)).toContain('Network unreachable');
    expect(html.match(/Try again/g)).toHaveLength(2);
    expect(textOf(html)).toContain(en('intelligence.capability.settingsTitle'));
    expect(textOf(html)).toContain(en('intelligence.capability.dryRunTitle'));
  });

  it('keeps the older data on screen, marked busy, when a refresh fails or is running', () => {
    const html = render({ snapshot: snapshotFixture(), isRefreshing: true, error: null });
    expect(html).toContain('aria-busy="true"');
    expect(textOf(html)).toContain(en('intelligence.capability.coverageTitle'));
  });
});

describe('loaded', () => {
  const loaded: SnapshotState = {
    snapshot: snapshotFixture({
      warnings: ['origin_http', 'no_fast_model', 'nothing_ready'],
      coverage: [rowFixture({ id: 'ai_image', readiness: 'off', hintEligible: false, hints: 3 })],
    }),
    isRefreshing: false,
    error: null,
  };

  it('shows the four cards in the order of the design: settings, coverage, dry run, adoption', () => {
    const html = render(loaded);
    const order = [
      'intelligence.capability.settingsTitle',
      'intelligence.capability.coverageTitle',
      'intelligence.capability.dryRunTitle',
      'intelligence.capability.adoptionTitle',
    ].map((key) => html.indexOf(en(key as 'intelligence.capability.settingsTitle')));
    expect(order.every((position) => position > 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
  });

  it('passes the warnings to the cards that explain them', () => {
    const html = render(loaded);
    for (const code of ['origin_http', 'no_fast_model', 'nothing_ready']) {
      expect(html, code).toMatch(new RegExp(`data-capability-(notice|hint)="${code}"`));
    }
  });

  it('has an accessible heading and one description, and nothing dangling', () => {
    const html = render(loaded);
    expect(html).toContain('<h2 class="sr-only">Capability awareness</h2>');
    expect(textOf(html)).toContain(en('intelligence.capability.description'));
    expect(danglingReferences(html)).toEqual([]);
  });

  it('makes inputs touch-sized without touching switches or checkboxes', () => {
    const html = render(loaded).replace(/&amp;/g, '&');
    expect(html).toContain('[&_input:not([type=checkbox])]:h-10');
    expect(html).toContain('[&_select]:h-10');
  });

  it('is written in Chinese on a Chinese screen', () => {
    const html = renderZh(
      <CapabilityTabView
        config={{ ...DEFAULT_CONFIG_VIEW, capability: settingsFixture() }}
        state={loaded}
        days={7}
        onDays={NOOP}
        onRetry={NOOP}
        onSave={vi.fn()}
        onGoToFastModel={NOOP}
        onGoTab={NOOP}
      />,
    );
    expect(html).toContain('能力感知');
    expect(html).toContain('前往配置');
  });
});

describe('the arrival menu and the failure closure (AC-CG-15, AC-CG-17)', () => {
  it('renders both switches and the menu limit', () => {
    const html = render({ snapshot: snapshotFixture(), isRefreshing: false, error: null });
    expect(html).toContain('data-capability-closure="on"');
    expect(textOf(html)).toContain(en('intelligence.capability.menuLabel'));
    expect(textOf(html)).toContain(en('intelligence.capability.recoveryLabel'));
    expect(textOf(html)).toContain(en('intelligence.capability.recoveryEscalateLabel'));
    expect(textOf(html)).toContain(en('intelligence.capability.menuMaxIdsLabel'));
  });

  it('starts from the defaults the server starts from', () => {
    expect(DEFAULT_CAPABILITY_SETTINGS.menu).toEqual({
      enabled: true,
      maxIds: 3,
      minCjkChars: 3,
      minChars: 8,
    });
    expect(DEFAULT_CAPABILITY_SETTINGS.failureRecovery).toEqual({
      enabled: true,
      muteTurns: 2,
      escalate: true,
    });
    expect(CAPABILITY_BOUNDS.menuMaxIds).toEqual({ min: 1, max: 3 });
  });

  it('shows the arrival menu as a source of its own in the distribution', () => {
    const html = render({
      snapshot: snapshotFixture({
        bySource: { lexicon: 4, reflection: 0, gap: 0, sticky: 0, intake: 0, menu: 9 },
      }),
      isRefreshing: false,
      error: null,
    });
    expect(html).toContain('data-distribution="menu"');
    expect(textOf(html)).toContain(en('intelligence.capability.sourceMenu'));
  });

  it('renders the menu decision of a dry run in both of its shapes', () => {
    const shown = renderToStaticMarkup(
      <CapabilityDryRunResultView
        result={dryRunFixture({ menu: { wouldShow: true, reason: null, ids: ['ai_image'] } })}
        budgetUnits={2000}
      />,
    );
    expect(textOf(shown)).toContain(en('intelligence.capability.menuDecisionShow'));
    const hidden = renderToStaticMarkup(
      <CapabilityDryRunResultView
        result={dryRunFixture({
          menu: { wouldShow: false, reason: 'capability_menu_no_arrival', ids: [] },
        })}
        budgetUnits={2000}
      />,
    );
    expect(textOf(hidden)).toContain(en('intelligence.capability.reasonMenuNoArrival'));
  });

  it('names the fifteenth gate and gives every gate a label and a reason', () => {
    expect(CHAIN_STEP_IDS).toHaveLength(15);
    expect(CHAIN_STEP_IDS[CHAIN_STEP_IDS.length - 1]).toBe('menu');
    expect(Object.keys(CHAIN_STEP_KEYS).sort()).toEqual([...CHAIN_STEP_IDS].sort());
    for (const id of CHAIN_STEP_IDS) {
      expect(en(CHAIN_STEP_KEYS[id].label).length, id).toBeGreaterThan(0);
      expect(en(CHAIN_STEP_KEYS[id].reason).length, id).toBeGreaterThan(0);
    }
    expect(en(CHAIN_STEP_KEYS.menu.label)).toBe('A task arrival gets the capability menu');
  });

  it('gives the arrival menu its own mode label and source label', () => {
    expect(en(MODE_KEYS.menu)).toBe('arrival menu');
    expect(en(SOURCE_KEYS.menu)).toBe('arrival menu');
  });
});
