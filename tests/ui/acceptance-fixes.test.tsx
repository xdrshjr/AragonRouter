import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { describePoolAvailability } from '@/components/console/credential-view';
import { LARGE_LIST_ROWS } from '@/components/console/providers/CredentialTable';
import { ProviderPoolCell } from '@/components/console/providers/ProviderPoolCell';
import { Table } from '@/components/ui/Table';
import type { CredentialSummary } from '@/components/console/types';

/**
 * Regressions found by the browser acceptance (docs/plans/provider-credential-pool/
 * acceptance/ACCEPTANCE.md): each one was only visible in a real browser, so each one is
 * pinned here at the level jsdom-free tests can reach.
 */

const SRC = fileURLToPath(new URL('../../src/', import.meta.url));
const css = readFileSync(join(SRC, 'app/globals.css'), 'utf8');

type Rgb = [number, number, number];

function block(selector: RegExp): Map<string, string> {
  const start = css.search(selector);
  const end = css.indexOf('}', start);
  const tokens = new Map<string, string>();
  for (const line of css.slice(css.indexOf('{', start) + 1, end).split(/\r?\n/)) {
    const match = /^\s*(--[a-z0-9-]+)\s*:\s*([^;]+);/i.exec(line);
    if (match?.[1] && match[2]) tokens.set(match[1], match[2].trim());
  }
  return tokens;
}

const dark = block(/:root\s*\{/);
const light = block(/^\s*html\.light\s*\{/m);

function hex(value: string): Rgb {
  const raw = value.replace('#', '');
  return [0, 2, 4].map((at) => parseInt(raw.slice(at, at + 2), 16)) as Rgb;
}

function rgba(value: string): { rgb: Rgb; alpha: number } {
  const parts = /rgba\(([^)]+)\)/.exec(value)?.[1]?.split(',').map((part) => Number(part.trim())) ?? [];
  return { rgb: [parts[0] ?? 0, parts[1] ?? 0, parts[2] ?? 0], alpha: parts[3] ?? 1 };
}

const over = (top: Rgb, alpha: number, bottom: Rgb): Rgb =>
  top.map((channel, index) => channel * alpha + (bottom[index] as number) * (1 - alpha)) as Rgb;

function luminance([r, g, b]: Rgb): number {
  const lin = (value: number): number => {
    const scaled = value / 255;
    return scaled <= 0.03928 ? scaled / 12.92 : ((scaled + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}

function contrast(foreground: Rgb, background: Rgb): number {
  const [light1, light2] = [luminance(foreground), luminance(background)].sort((a, b) => b - a);
  return ((light1 as number) + 0.05) / ((light2 as number) + 0.05);
}

describe('light palette keeps accent text readable (WCAG 1.4.3, 4.5:1)', () => {
  const page = hex(light.get('--bg') as string);
  const surface = hex(light.get('--surface') as string);

  it.each([
    ['--brand', '--brand-soft'],
    ['--danger-text', '--danger-soft'],
    ['--warning', '--warning-soft'],
    ['--info', '--info-soft'],
  ])('%s on the page, on its own tint and on a card', (accent, soft) => {
    const color = hex(light.get(accent) as string);
    const tint = rgba(light.get(soft) as string);
    expect(contrast(color, page)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(color, surface)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(color, over(tint.rgb, tint.alpha, page))).toBeGreaterThanOrEqual(4.5);
  });

  it('white text on the primary button fill', () => {
    expect(light.get('--on-brand')).toBe('#ffffff');
    expect(contrast(hex('#ffffff'), hex(light.get('--brand') as string))).toBeGreaterThanOrEqual(4.5);
  });

  it('muted text stays readable on a selected row', () => {
    const tint = rgba(light.get('--select-tint') as string);
    const row = over(tint.rgb, tint.alpha, surface);
    expect(contrast(hex(light.get('--text-muted') as string), row)).toBeGreaterThanOrEqual(4.5);
  });
});

describe('dark palette keeps tinted rows and danger labels readable', () => {
  const surface = hex(dark.get('--surface') as string);

  it('danger text on its tint and muted text on a selected row', () => {
    const danger = rgba(dark.get('--danger-soft') as string);
    expect(
      contrast(hex(dark.get('--danger-text') as string), over(danger.rgb, danger.alpha, surface)),
    ).toBeGreaterThanOrEqual(4.5);
    const tint = rgba(dark.get('--select-tint') as string);
    const row = over(tint.rgb, tint.alpha, surface);
    expect(contrast(hex(dark.get('--text-muted') as string), row)).toBeGreaterThanOrEqual(4.5);
  });
});

describe('table scroll container', () => {
  it('is a positioned box, so absolutely positioned sr-only text cannot widen the page', () => {
    const markup = renderToStaticMarkup(
      <Table caption="x" minWidth={900}>
        <tbody />
      </Table>,
    );
    expect(markup).toMatch(/class="relative w-full overflow-x-auto"/);
  });
});

describe('long key lists', () => {
  it('skip off-screen rows from LARGE_LIST_ROWS on, with CSS only', () => {
    expect(LARGE_LIST_ROWS).toBe(500);
    expect(css).toMatch(/\[data-large-list='true'\] tbody > tr[\s\S]*content-visibility: auto/);
  });
});

describe('pool cell wording', () => {
  const summary: CredentialSummary = {
    total: 5,
    enabled: 5,
    available: 5,
    cooling: 0,
    attention: 4,
    disabled: 0,
  };

  it('says how many keys are usable, not merely not cooling', () => {
    expect(describePoolAvailability(summary)).toBe('5 / 5 available');
    expect(describePoolAvailability(summary, 1)).toBe('1 / 5 usable');
    const html = renderToStaticMarkup(<ProviderPoolCell summary={summary} maskedKey="" usable={1} />);
    expect(html).toContain('1 / 5 usable');
    expect(html).not.toContain('5 / 5 available');
  });
});
