/**
 * The usage meter (spec 3.3, 9.1): neutral below 80%, warning from 80%, danger at 100%, and a
 * dashed "no limit" track instead of an empty bar. The state is pinned as a pure function and
 * then as markup, because the contract is also about what a screen reader is told.
 */

import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { UsageMeter } from '@/components/console/billing/UsageMeter';
import { describeUsage } from '@/components/console/billing/usage-meter-state';
import { MiniUsage } from '@/components/console/subscriptions/MiniUsage';
import { renderWithLocale } from '../support/i18n';

describe('describeUsage', () => {
  it('is neutral at 0 and at 79 of 100', () => {
    expect(describeUsage(0, 100)).toMatchObject({ level: 'ok', tone: 'neutral', percent: 0 });
    expect(describeUsage(79, 100)).toMatchObject({ level: 'ok', tone: 'neutral', percent: 79 });
  });

  it('starts warning exactly at 80 and stays a warning up to 99', () => {
    expect(describeUsage(80, 100)).toMatchObject({ level: 'warning', tone: 'warning', percent: 80 });
    expect(describeUsage(99, 100)).toMatchObject({ level: 'warning', percent: 99 });
  });

  it('turns danger at 100 and beyond, without a percentage above 100', () => {
    expect(describeUsage(100, 100)).toMatchObject({ level: 'exhausted', tone: 'danger', percent: 100 });
    const over = describeUsage(130, 100);
    expect(over).toMatchObject({ level: 'exhausted', percent: 100, remaining: 0 });
  });

  it('compares products, so 79.9 percent never warns and 80.0 percent always does', () => {
    expect(describeUsage(7999, 10_000).level).toBe('ok');
    expect(describeUsage(8000, 10_000).level).toBe('warning');
    expect(describeUsage(4, 5).level).toBe('warning');
    expect(describeUsage(3, 5).level).toBe('ok');
  });

  it('treats a limit of 0 as no limit: no percentage, no remaining, neutral', () => {
    expect(describeUsage(123_456, 0)).toEqual({
      level: 'unlimited',
      used: 123_456,
      limit: null,
      percent: 0,
      remaining: null,
      tone: 'neutral',
    });
  });

  it('reports what is left and survives nonsense input', () => {
    expect(describeUsage(7420, 50_000).remaining).toBe(42_580);
    expect(describeUsage(Number.NaN, 100)).toMatchObject({ used: 0, level: 'ok' });
    expect(describeUsage(-5, 100)).toMatchObject({ used: 0 });
    expect(describeUsage(5, Number.NaN).level).toBe('unlimited');
  });
});

describe('UsageMeter markup', () => {
  function render(used: number, limit: number): string {
    return renderWithLocale(<UsageMeter label="Requests" used={used} limit={limit} />, 'en');
  }

  it('is a progressbar with min, max, now and a spoken value', () => {
    const html = render(7420, 50_000);
    expect(html).toContain('role="progressbar"');
    expect(html).toContain('aria-valuemin="0"');
    expect(html).toContain('aria-valuemax="50000"');
    expect(html).toContain('aria-valuenow="7420"');
    expect(html).toContain('aria-label="Requests"');
    expect(html).toContain('7,420 / 50,000');
    expect(html).toContain('42,580 left');
    expect(html).toContain('Within the limit');
  });

  it('uses monospaced tabular figures for the numbers', () => {
    const html = render(7420, 50_000);
    expect(html).toMatch(/class="mono tabular[^"]*"[^>]*>7,420 \/ 50,000/);
  });

  it('says "approaching the limit" in words at 80 percent, not only in colour', () => {
    const html = render(80, 100);
    expect(html).toContain('data-level="warning"');
    expect(html).toContain('bg-warning');
    expect(html).toContain('Approaching the limit');
  });

  it('says "limit reached" in words and in the danger tone at 100 percent', () => {
    const html = render(100, 100);
    expect(html).toContain('data-level="exhausted"');
    expect(html).toContain('bg-danger');
    expect(html).toContain('Limit reached');
    expect(html).toContain('0 left');
  });

  it('draws a neutral bar below 80 percent', () => {
    const html = render(79, 100);
    expect(html).toContain('bg-muted');
    expect(html).not.toContain('bg-warning');
    expect(html).not.toContain('bg-danger');
  });

  it('shows a dashed track and "No limit" instead of a bar when unlimited', () => {
    const html = render(55, 0);
    expect(html).not.toContain('role="progressbar"');
    expect(html).toContain('border-dashed');
    expect(html).toContain('55 · no limit');
    expect(html).toContain('No limit');
  });

  it('speaks Chinese when the language is Chinese', () => {
    const html = renderWithLocale(<UsageMeter label="请求数" used={80} limit={100} />, 'zh-CN');
    expect(html).toContain('接近限额');
    expect(html).toContain('剩余 20');
  });

  it('gives the compact table meter the same tones', () => {
    const warning = renderToStaticMarkup(<MiniUsage used={90} limit={100} />);
    expect(warning).toContain('data-level="warning"');
    expect(warning).toContain('role="progressbar"');
    const unlimited = renderToStaticMarkup(<MiniUsage used={90} limit={0} />);
    expect(unlimited).not.toContain('role="progressbar"');
  });
});
