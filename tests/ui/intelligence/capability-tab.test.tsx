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
import { rowFixture, settingsFixture, snapshotFixture } from './support/capability-fixtures';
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
