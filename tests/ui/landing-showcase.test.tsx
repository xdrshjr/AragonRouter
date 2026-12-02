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
import { HEXAGON_AXES } from '@/components/landing/landing-content';
import { radarPoints } from '@/components/landing/landing-motion';
import { LandingBenchmarkChart } from '@/components/landing/LandingBenchmarkChart';
import { LandingBenchmarks } from '@/components/landing/LandingBenchmarks';
import { LandingHexagonChart } from '@/components/landing/LandingHexagonChart';
import { LandingReveal } from '@/components/landing/LandingReveal';
import { createTranslator } from '@/i18n/translate';

const { t } = createTranslator('en');

function count(markup: string, needle: string): number {
  return markup.split(needle).length - 1;
}

const AXES = HEXAGON_AXES.map((axis) => ({
  id: axis.id,
  name: t(axis.nameKey),
  base: axis.base,
  boosted: axis.boosted,
}));

const RADAR_LABELS = { chart: 'Capability coverage', base: 'Stock model', boosted: 'Evolved' };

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

describe('AC-136: the hexagon is the full shape before hydration', () => {
  const markup = renderToStaticMarkup(<LandingHexagonChart axes={AXES} labels={RADAR_LABELS} />);

  it('is one named image with a label at the end of every axis', () => {
    expect(count(markup, 'role="img"')).toBe(1);
    expect(count(markup, 'aria-label="Capability coverage"')).toBe(2);
    for (const name of ['Generation', 'Memory', 'Experience', 'Reflection', 'Tools', 'Process']) {
      expect(markup, name).toContain(`>${name}</text>`);
    }
  });

  it('draws the whole hexagon over the stock model’s single spike', () => {
    const evolved = `data-shape="boosted" points="${radarPoints([5, 5, 5, 5, 5, 5])}"`;
    const stock = `data-shape="base" points="${radarPoints([5, 1, 1, 1, 1, 1])}"`;
    expect(markup).toContain(evolved);
    expect(markup).toContain(stock);
    expect(count(markup, 'class="fill-brand"')).toBe(6);
  });

  it('announces the evolved side as the pressed toggle, and the stock side as not pressed', () => {
    const stock = markup.indexOf('aria-pressed="false"');
    const evolved = markup.indexOf('aria-pressed="true"');
    expect(stock).toBeGreaterThan(-1);
    expect(evolved).toBeGreaterThan(-1);
    expect(stock).toBeLessThan(evolved);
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
    expect(count(markup, 'Reference values')).toBe(1);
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
    const label = markup.indexOf('Reference values');
    const table = markup.indexOf('<table');
    expect(chart).toBeGreaterThan(-1);
    expect(label).toBeGreaterThan(chart);
    expect(table).toBeGreaterThan(label);
  });
});
