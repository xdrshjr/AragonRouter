/**
 * AC-134 / AC-136 / AC-138 (the rendering half): what the three client islands put on the wire.
 *
 * `renderToStaticMarkup` is exactly what the server sends - no effects, no timers - so every
 * assertion here is a statement about the page a visitor gets before JavaScript runs.
 */

import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { BENCHMARK_INPUT } from '@/components/landing/landing-benchmarks';
import { buildBenchmarkSection } from '@/components/landing/landing-benchmark-view';
import { CAPABILITY_IDS } from '@/lib/media/types';
import { ROBOT_MODULES } from '@/components/landing/landing-content';
import { LandingBenchmarkChart } from '@/components/landing/LandingBenchmarkChart';
import { LandingBenchmarks } from '@/components/landing/LandingBenchmarks';
import { LandingHexagon } from '@/components/landing/LandingHexagon';
import { LandingProof } from '@/components/landing/LandingProof';
import { LandingReveal } from '@/components/landing/LandingReveal';
import { createTranslator } from '@/i18n/translate';

const { t } = createTranslator('en');

function count(markup: string, needle: string): number {
  return markup.split(needle).length - 1;
}

describe('AC-134: the benchmark chart is the finished picture before hydration', () => {
  const markup = renderToStaticMarkup(
    <LandingBenchmarkChart view={buildBenchmarkSection(BENCHMARK_INPUT, t).chart} />,
  );

  it('is server-rendered in the settled stage', () => {
    expect(markup).toContain('data-chart="benchmarks"');
    expect(markup).toContain('data-stage="2"');
    expect(markup).not.toContain('data-stage="0"');
  });

  it('draws one connector, one gain and one reference tick per suite, with both rivals', () => {
    expect(count(markup, 'data-link=')).toBe(5);
    expect(count(markup, 'class="landing-own rounded-sm')).toBe(5);
    expect(count(markup, 'bg-text" style="left:')).toBe(5);
    expect(count(markup, 'border border-muted bg-surface')).toBe(10);
  });

  it('staggers the rows by a constant the stylesheet agrees with', () => {
    for (const delay of [0, 60, 120, 180, 240]) {
      expect(markup, String(delay)).toContain(`--row-delay:${delay}ms`);
    }
    expect(markup).not.toContain('--row-delay:300ms');
  });

  it('prints every final score once, in the row heads', () => {
    for (const score of [
      '62.0',
      '77.5',
      '48.5',
      '66.0',
      '59.0',
      '74.5',
      '71.0',
      '84.5',
      '76.5',
      '88.0',
    ]) {
      expect(count(markup, `>${score}</span>`), score).toBe(1);
    }
  });

  it('keeps the drawing out of the accessibility tree and the replay button in it', () => {
    expect(markup).toContain('<div aria-hidden="true" class="mt-5">');
    expect(markup).toContain('Replay the animation</button>');
    expect(markup).not.toContain('aria-hidden="true"><button');
  });
});

describe.each(['en', 'zh-CN'] as const)('robot capabilities in %s', (locale) => {
  it('renders six distinct sockets with their task descriptions before hydration', () => {
    const { t } = createTranslator(locale);
    const markup = renderToStaticMarkup(<LandingHexagon t={t} />);
    expect(ROBOT_MODULES.map(({ id }) => id)).toEqual(CAPABILITY_IDS);
    expect(markup).toContain(t('landing.hexagon.core'));
    expect(count(markup, '<h3')).toBe(6);
    expect(new Set(ROBOT_MODULES.map(({ port }) => port.join(','))).size).toBe(6);
    for (const { port, nameKey, factKey } of ROBOT_MODULES) {
      expect(markup).toContain(`cx="${port[0]}" cy="${port[1]}"`);
      expect(markup).toContain(t(nameKey));
      expect(markup).toContain(t(factKey));
    }
    expect(markup).not.toContain('<button');
  });
});

describe('AC-138: the scroll reveal is plain visible content before hydration', () => {
  it('renders `static`, and never the hidden state', () => {
    const markup = renderToStaticMarkup(
      <LandingReveal delay={120}>
        <p>content</p>
      </LandingReveal>,
    );
    expect(markup).toContain('data-reveal="static"');
    expect(markup).not.toContain('armed');
    expect(markup).toContain('--reveal-delay:120ms');
    expect(markup).toContain('<p>content</p>');
  });
});

describe('AC-186 / AC-187: the provenance label ships, the capsule does not', () => {
  // The whole benchmarks section, as the server sends it: the label under the axis is what
  // replaced the "these numbers only show the layout" apology and its badge. Both are decided
  // by the view model, so this renders the real section rather than a stand-in.
  const markup = renderToStaticMarkup(<LandingBenchmarks t={t} />);

  it('prints the provenance label once and never the retired wording', () => {
    expect(count(markup, t('landing.benchmarks.source.reference'))).toBe(1);
    for (const retired of ['示意数据', 'Illustrative data', 'show the layout']) {
      expect(markup, retired).not.toContain(retired);
    }
  });

  it('draws no capsule badge beside the heading', () => {
    // The exact class set the badge used. A pill anywhere in this section means it came back.
    expect(markup).not.toContain('rounded-sm px-2 py-0.5');
  });

  it('puts the label after the drawing and before the table', () => {
    const chart = markup.indexOf('data-chart="benchmarks"');
    const label = markup.indexOf(t('landing.benchmarks.source.reference'));
    const table = markup.indexOf('<table');
    expect(chart).toBeGreaterThan(-1);
    expect(label).toBeGreaterThan(chart);
    expect(table).toBeGreaterThan(label);
  });
});

describe('the RSI poster example', () => {
  it.each(['zh-CN', 'en'] as const)('shows correction, acceptance and reuse in %s', (locale) => {
    const { t } = createTranslator(locale);
    const markup = renderToStaticMarkup(<LandingProof t={t} />);
    expect(markup).toContain(t('landing.proof.label'));
    const steps = [
      t('landing.proof.before.body'),
      t('landing.proof.skill.rule'),
      t('landing.proof.skill.accepted'),
      t('landing.proof.after.body'),
    ].map((text) => markup.indexOf(text));
    expect(steps[0]).toBeGreaterThan(-1);
    expect(steps).toEqual([...steps].sort((a, b) => a - b));
    expect(markup).not.toContain('<img');
  });
});
