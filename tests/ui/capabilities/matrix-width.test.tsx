/**
 * W3-6 b / D-28: at 768 px the capability matrix lost its two right-hand columns ("Today" and
 * the daily limit) to a horizontal scroll inside its card. There is no layout engine here, so
 * the rule is pinned as arithmetic over the real numbers: the console frame (`AuthGuard.tsx`
 * and the Tailwind config), the table's own minimum width, and the media query that decides
 * between the table and the cards. The browser walkthrough measures the same thing for real.
 */

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import {
  CapabilityMatrix,
  MATRIX_CARD_QUERY,
  MATRIX_TABLE_MIN_WIDTH,
  type MatrixActions,
} from '@/components/console/capabilities/CapabilityMatrix';
import { en } from '../support/i18n';
import { capability } from './support/fixtures';

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));

function read(relative: string): string {
  return readFileSync(join(ROOT, relative), 'utf8');
}

const NOOP_ACTIONS: MatrixActions = {
  onToggle: () => undefined,
  onSaveLimit: async () => true,
  onStep: () => undefined,
  onNextAction: () => undefined,
  onOpenGrants: () => undefined,
};

const PROPS = {
  capabilities: [capability()],
  pendingIds: new Set<string>(),
  isEnabled: () => true,
  actions: NOOP_ACTIONS,
};

/** The numbers of the console frame, read from the sources that set them. */
function readFrame(): { rail: number; sidePadding: (viewport: number) => number; maxMain: number } {
  const guard = read('src/components/console/AuthGuard.tsx');
  const rail = /RAIL_CLASS =\s*'[^']*\bw-(\d+)\b[^']*\blg:block/.exec(guard)?.[1];
  const shift = /className="lg:pl-(\d+)"/.exec(guard)?.[1];
  const padding = /<main\b[^>]*\bpx-(\d+) [^>]*\bsm:px-(\d+)\b/.exec(guard);
  const maxMain = /\bconsole: '(\d+)px'/.exec(read('tailwind.config.ts'))?.[1];
  expect(rail, 'the rail width class').toBeDefined();
  expect(shift, 'the content is pushed by the rail width').toBe(rail);
  expect(padding, 'the page padding classes').not.toBeNull();
  const UNIT = 4;
  return {
    rail: Number(rail) * UNIT,
    sidePadding: (viewport) => Number(padding?.[viewport >= 640 ? 2 : 1]) * UNIT,
    maxMain: Number(maxMain),
  };
}

/** Width the matrix has to itself at `viewport`, in CSS pixels. */
function containerWidth(viewport: number): number {
  const frame = readFrame();
  const beside = viewport >= 1024 ? frame.rail : 0;
  const main = Math.min(frame.maxMain, viewport - beside);
  return main - 2 * frame.sidePadding(viewport);
}

function cardsAt(viewport: number): boolean {
  const limit = Number(/max-width:\s*(\d+)px/.exec(MATRIX_CARD_QUERY)?.[1]);
  return viewport <= limit;
}

describe('where the matrix switches from the table to the cards', () => {
  it('reads the frame from the real sources', () => {
    expect(readFrame().rail).toBe(224);
    expect(readFrame().maxMain).toBe(1200);
    expect(readFrame().sidePadding(768)).toBe(24);
    expect(readFrame().sidePadding(360)).toBe(16);
  });

  it('never shows a table in a container narrower than the table needs', () => {
    const overflowing: number[] = [];
    for (let viewport = 320; viewport <= 2560; viewport += 1) {
      if (!cardsAt(viewport) && containerWidth(viewport) < MATRIX_TABLE_MIN_WIDTH) {
        overflowing.push(viewport);
      }
    }
    expect(overflowing).toEqual([]);
  });

  it('draws cards at 768 px, where the table used to scroll its last columns away', () => {
    expect(containerWidth(768)).toBeLessThan(MATRIX_TABLE_MIN_WIDTH);
    expect(cardsAt(768)).toBe(true);
  });

  it('also draws cards at 1024 px, where the rail takes 224 px of the screen', () => {
    expect(containerWidth(1024)).toBeLessThan(MATRIX_TABLE_MIN_WIDTH);
    expect(cardsAt(1024)).toBe(true);
  });

  it('keeps the table on a wide screen, as late as the container really allows', () => {
    expect(cardsAt(1360)).toBe(false);
    expect(cardsAt(1920)).toBe(false);
    const firstTable = [...Array(2000).keys()].map((i) => i + 320).find((v) => !cardsAt(v));
    expect(containerWidth(firstTable ?? 0)).toBeGreaterThanOrEqual(MATRIX_TABLE_MIN_WIDTH);
    // One pixel earlier the container is too small: the breakpoint is not higher than it must be.
    expect(containerWidth((firstTable ?? 0) - 1)).toBeLessThan(MATRIX_TABLE_MIN_WIDTH);
  });

  it('uses the same minimum width for the table and for the decision', () => {
    const source = read('src/components/console/capabilities/CapabilityMatrix.tsx');
    expect(source).toContain('minWidth={MATRIX_TABLE_MIN_WIDTH}');
    expect(source).not.toMatch(/minWidth=\{\d+\}/);
    expect(source).toContain('useMediaQuery(MATRIX_CARD_QUERY)');
  });

  it('draws the first frame as the table, so the server markup and hydration agree', () => {
    const html = renderToStaticMarkup(<CapabilityMatrix {...PROPS} narrow={false} />);
    expect(html).toContain('<table');
  });
});

describe('the cards carry everything the table does', () => {
  /** The facts a row shows, as markup fragments both layouts must contain. */
  const FACTS = [
    'role="switch"',
    'Calls 12',
    'Errors 1',
    'value="20"',
    'Ready',
    'AI image generation',
    '>images<',
  ];

  it('shows the same facts as the table, with the two labels of the right-hand columns', () => {
    const table = renderToStaticMarkup(<CapabilityMatrix {...PROPS} narrow={false} />);
    const cards = renderToStaticMarkup(<CapabilityMatrix {...PROPS} narrow />);
    for (const fact of FACTS) {
      expect(table, `table: ${fact}`).toContain(fact);
      expect(cards, `cards: ${fact}`).toContain(fact);
    }
    expect(cards).not.toContain('<table');
    expect(cards).toContain(en('capability.matrix.today'));
    expect(cards).toContain(en('capability.matrix.dailyLimit'));
    expect(cards).toContain(en('capability.matrix.tiers'));
  });
});
