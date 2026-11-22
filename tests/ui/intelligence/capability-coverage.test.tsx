/**
 * The coverage card (AC-CA-21): six rows, the readiness vocabulary of /console/capabilities,
 * the three tier grants, window counts, the "go configure" link for a capability that cannot be
 * served and the banners for `nothing_ready` and `reflection_off_everywhere`.
 */

import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { CapabilityCoverageCard } from '@/components/console/intelligence/capability/CapabilityCoverageCard';
import {
  CAPABILITY_IDS,
  READINESS_STATES,
  type CapabilitySnapshot,
} from '@/components/console/intelligence/capability/capability-types';
import { en, renderZh } from '../support/i18n';
import { rowFixture, snapshotFixture } from './support/capability-fixtures';
import { danglingReferences, textOf } from './support/markup';

function render(snapshot: CapabilitySnapshot): string {
  return renderToStaticMarkup(<CapabilityCoverageCard snapshot={snapshot} />);
}

describe('the rows', () => {
  it('renders one row per capability, in registry order, with its name and id', () => {
    const html = render(snapshotFixture());
    const rows = [...html.matchAll(/data-capability-row="([a-z_]+)"/g)].map((match) => match[1]);
    expect(rows).toEqual([...CAPABILITY_IDS]);
    expect(textOf(html)).toContain(en('media.cap.aiImage'));
    expect(textOf(html)).toContain('image_search');
  });

  it('is a table for assistive technology: column headers, rows and cells', () => {
    const html = render(snapshotFixture());
    expect(html).toContain('role="table"');
    expect(html.match(/role="columnheader"/g)).toHaveLength(6);
    expect(html.match(/role="row"/g)).toHaveLength(7);
    expect(html).toContain(`aria-label="${en('intelligence.capability.coverageTitle')}"`);
  });

  it('uses the readiness words of the capabilities console, with a spoken prefix', () => {
    for (const state of READINESS_STATES) {
      const html = render(
        snapshotFixture({ coverage: [rowFixture({ readiness: state, hintEligible: state === 'ready' })] }),
      );
      const label = en(
        {
          off: 'capability.readiness.off',
          no_provider: 'capability.readiness.noProvider',
          no_credential: 'capability.readiness.noCredential',
          down: 'capability.readiness.down',
          degraded: 'capability.readiness.degraded',
          ready: 'capability.readiness.ready',
        }[state] as 'capability.readiness.off',
      );
      expect(textOf(html), state).toContain(label);
      expect(textOf(html), state).toContain(`${en('capability.readiness.srPrefix')}:`);
    }
  });

  it('shows the three tier grants as words with a spoken state, never by colour alone', () => {
    const html = render(
      snapshotFixture({
        coverage: [rowFixture({ tierGrants: { basic: false, standard: true, premium: true } })],
      }),
    );
    expect(textOf(html)).toContain(`${en('capability.tier.basic')} ${en('capability.tier.denied')}`);
    expect(textOf(html)).toContain(`${en('capability.tier.standard')} ${en('capability.tier.allowed')}`);
    expect(textOf(html)).toContain(`${en('capability.tier.premium')} ${en('capability.tier.allowed')}`);
  });

  it('prints the offered, followed and unmet counts of the window, with a label for narrow screens', () => {
    const html = render(
      snapshotFixture({ coverage: [rowFixture({ hints: 41, followed: 17, unmet: 3 })], days: 30 }),
    );
    const text = textOf(html);
    for (const value of ['41', '17', '3']) expect(text).toContain(value);
    expect(text).toContain(en('intelligence.capability.coverageDescription', { days: 30 }));
    expect(html).toContain('sm:hidden');
  });

  it('marks a ready capability that is on the exclude list', () => {
    const html = render(snapshotFixture({ coverage: [rowFixture({ hintEligible: false })] }));
    expect(textOf(html)).toContain(en('intelligence.capability.excludedBadge'));
    expect(textOf(render(snapshotFixture()))).not.toContain(en('intelligence.capability.excludedBadge'));
  });
});

describe('the "go configure" link', () => {
  it('appears for every state that cannot be served, and points at /console/capabilities', () => {
    for (const state of ['off', 'no_provider', 'no_credential', 'down'] as const) {
      const html = render(snapshotFixture({ coverage: [rowFixture({ readiness: state })] }));
      expect(html, state).toMatch(/<a [^>]*href="\/console\/capabilities"/);
      expect(textOf(html), state).toContain(en('intelligence.capability.goConfigure'));
    }
  });

  it('is absent for ready and degraded rows', () => {
    for (const state of ['ready', 'degraded'] as const) {
      const html = render(snapshotFixture({ coverage: [rowFixture({ readiness: state })] }));
      expect(html, state).not.toContain('href="/console/capabilities"');
    }
  });

  it('is large enough to touch and shows a focus ring', () => {
    const html = render(snapshotFixture({ coverage: [rowFixture({ readiness: 'off' })] }));
    expect(html).toMatch(/<a [^>]*min-h-10/);
    expect(html).toMatch(/<a [^>]*focus-visible:outline/);
  });
});

describe('the banners', () => {
  it('says when nothing can be served, as a status region', () => {
    const html = render(
      snapshotFixture({
        warnings: ['nothing_ready'],
        coverage: CAPABILITY_IDS.map((id) => rowFixture({ id, readiness: 'off', hintEligible: false })),
      }),
    );
    expect(html).toMatch(/role="status"[^>]*data-capability-notice="nothing_ready"/);
    expect(textOf(html)).toContain(en('intelligence.capability.warnNothingReady'));
  });

  it('says when reflection is off everywhere', () => {
    const html = render(snapshotFixture({ warnings: ['reflection_off_everywhere'] }));
    expect(html).toContain('data-capability-notice="reflection_off_everywhere"');
    expect(textOf(html)).toContain(en('intelligence.capability.warnReflectionOff'));
  });

  it('shows no banner for a healthy set-up', () => {
    expect(render(snapshotFixture())).not.toContain('data-capability-notice');
  });
});

describe('states and language', () => {
  it('shows an empty state instead of a table when the server sent no rows', () => {
    const html = render(snapshotFixture({ coverage: [] }));
    expect(textOf(html)).toContain(en('intelligence.capability.coverageEmpty'));
    expect(html).not.toContain('role="table"');
  });

  it('keeps every reference in the markup resolvable', () => {
    expect(danglingReferences(render(snapshotFixture()))).toEqual([]);
  });

  it('turns the grid into stacked cards on narrow screens and a row from the sm breakpoint', () => {
    const html = render(snapshotFixture());
    expect(html).toContain('sm:grid-cols-[');
    expect(html).toContain('hidden');
    expect(html).not.toMatch(/overflow-x-auto/);
  });

  it('is written in Chinese on a Chinese screen', () => {
    const html = renderZh(<CapabilityCoverageCard snapshot={snapshotFixture({ warnings: ['nothing_ready'] })} />);
    expect(html).toContain('覆盖度');
    expect(html).toContain('六项能力目前都无法提供服务');
  });
});
