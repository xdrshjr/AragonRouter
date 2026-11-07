/**
 * C-EGRESS acceptance: the airport surface is painted with the shared design system.
 *
 * Nothing here is a taste judgement. The console ships one hand-written kit
 * (`src/components/ui/**`) and one token palette whose dark/light symmetry is pinned by
 * `tests/ui/tokens.test.ts`; a screen that invents a colour, an `rgba()` or a `dark:`
 * override looks right in the theme the author happened to use and breaks in the other one.
 * The files are enumerated, so a module added to `src/components/console/airports/`
 * tomorrow is covered by the same rule.
 */

import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const AIRPORTS_DIR = 'src/components/console/airports';

function read(relative: string): string {
  return readFileSync(join(ROOT, relative), 'utf8');
}

/** Every source file this work package owns, plus the two it edits. */
function surfaceFiles(): string[] {
  const modules = readdirSync(join(ROOT, AIRPORTS_DIR))
    .filter((name) => name.endsWith('.ts') || name.endsWith('.tsx'))
    .sort()
    .map((name) => `${AIRPORTS_DIR}/${name}`);
  return [
    ...modules,
    'src/components/console/ProvidersPanel.tsx',
    'src/components/console/LogTable.tsx',
    'src/components/console/nav.ts',
    'src/components/console/api/airports.ts',
    'src/components/console/api/airports-shapes.ts',
    'src/app/console/airports/page.tsx',
  ];
}

const SURFACE = surfaceFiles();

/** Tailwind's stock palette: reachable, but it is not this project's palette. */
const STOCK_PALETTE =
  '(gray|slate|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|' +
  'teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose)-\\d{2,3}';
const COLOUR_UTILITY =
  '(bg|text|border|ring|fill|stroke|divide|outline|from|to|via|shadow|decoration|caret|accent)';

/** Lines as the project counts them: newline characters, no trailing phantom line. */
function lineCount(relative: string): number {
  const text = read(relative);
  return text.split('\n').length - (text.endsWith('\n') ? 1 : 0);
}

describe('the airport surface is covered, not sampled', () => {
  it('enumerates every new module and the files it edits', () => {
    expect(SURFACE).toContain(`${AIRPORTS_DIR}/AirportsPanel.tsx`);
    expect(SURFACE).toContain(`${AIRPORTS_DIR}/NodeTable.tsx`);
    expect(SURFACE).toContain(`${AIRPORTS_DIR}/airport-copy.ts`);
    expect(SURFACE).toContain('src/components/console/ProvidersPanel.tsx');
    expect(SURFACE).toContain('src/components/console/LogTable.tsx');
    expect(SURFACE.length).toBeGreaterThanOrEqual(18);
  });

  it('the guards can actually fail (no vacuous regex)', () => {
    expect('#3b82f6').toMatch(/#[0-9a-fA-F]{6}/);
    expect('rgb(1, 2, 3)').toMatch(/\b(rgba?|hsla?)\(/);
    expect('bg-red-500').toMatch(new RegExp(`${COLOUR_UTILITY}-${STOCK_PALETTE}\\b`));
    expect('text-muted').not.toMatch(new RegExp(`${COLOUR_UTILITY}-${STOCK_PALETTE}\\b`));
  });
});

describe('the airport surface is painted only with design tokens', () => {
  it('never hardcodes a colour value or an inline colour style', () => {
    for (const file of SURFACE) {
      const source = read(file);
      expect(source, `${file} contains a hex colour`).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
      expect(source, `${file} contains rgb()/hsl()`).not.toMatch(/\b(rgba?|hsla?)\(/);
      expect(source, `${file} sets a colour through an inline style`).not.toMatch(
        /style=\{\{[^}]*(color|background)/,
      );
    }
  });

  it('never borrows the stock Tailwind palette', () => {
    const pattern = new RegExp(`${COLOUR_UTILITY}-${STOCK_PALETTE}\\b`, 'g');
    for (const file of SURFACE) {
      const hits = read(file).match(pattern) ?? [];
      expect(hits, `${file} uses the stock palette: ${hits.join(', ')}`).toEqual([]);
    }
  });

  it('never branches on the theme in a class or a media query', () => {
    for (const file of SURFACE) {
      const source = read(file);
      expect(source, `${file} uses a dark: override`).not.toMatch(/\bdark:[a-z]/);
      expect(source, `${file} uses a light: override`).not.toMatch(/\blight:[a-z]/);
      expect(source, `${file} ships its own media query`).not.toMatch(/@media/);
    }
  });

  it('paints with the semantic tokens the palette actually defines', () => {
    const joined = SURFACE.map((file) => read(file)).join('\n');
    for (const utility of [
      'text-muted',
      'text-text',
      'border-border',
      'bg-surface',
      'text-danger',
      'text-warning',
    ]) {
      expect(joined, `no airport module paints with ${utility}`).toContain(utility);
    }
    // The soft backgrounds are tokens, never literal colours.
    expect(joined).toContain('var(--warning-soft)');
    expect(joined).toContain('var(--danger-soft)');
  });
});

describe('the airport surface reuses the kit instead of re-implementing it', () => {
  it('renders tables, badges, switches and dialogs from `ui/*`', () => {
    for (const file of [
      `${AIRPORTS_DIR}/AirportListTable.tsx`,
      `${AIRPORTS_DIR}/NodeTable.tsx`,
      `${AIRPORTS_DIR}/EgressEngineCard.tsx`,
      `${AIRPORTS_DIR}/SyncReportDialog.tsx`,
    ]) {
      const source = read(file);
      expect(source, `${file} must use the shared Table`).toContain("from '@/components/ui/Table'");
      expect(source, `${file} must not build a table`).not.toMatch(/<table\b/);
      expect(source, `${file} must not build a header`).not.toMatch(/<thead\b/);
    }
    for (const file of [
      `${AIRPORTS_DIR}/AirportFormDialog.tsx`,
      `${AIRPORTS_DIR}/NodeDetailDialog.tsx`,
      `${AIRPORTS_DIR}/SyncReportDialog.tsx`,
      `${AIRPORTS_DIR}/ProviderEgressDialog.tsx`,
    ]) {
      const source = read(file);
      expect(source, `${file} must use the shared Modal`).toContain("from '@/components/ui/Modal'");
      expect(source, `${file} must not build an overlay`).not.toMatch(/fixed inset-0/);
    }
    expect(read(`${AIRPORTS_DIR}/NodeTable.tsx`)).toContain("from '@/components/ui/Switch'");
    expect(read(`${AIRPORTS_DIR}/NodeFilterBar.tsx`)).toContain("from '@/components/ui/Select'");
  });

  it('uses the shared empty state for all three empty cases', () => {
    const table = read(`${AIRPORTS_DIR}/NodeTable.tsx`);
    const airports = read(`${AIRPORTS_DIR}/AirportListTable.tsx`);
    for (const source of [table, airports]) {
      expect(source).toContain("from '@/components/ui/EmptyState'");
      expect(source).toContain('<EmptyState');
    }
    // Three distinct messages, all from `airport-copy.ts`.
    for (const constant of [
      'NODES_CORE_REQUIRED_TITLE',
      'NODES_FILTER_EMPTY_TITLE',
      'NODES_EMPTY_TITLE',
      'AIRPORTS_EMPTY_TITLE',
    ]) {
      expect(table + airports, constant).toContain(constant);
    }
  });

  it('keeps the human copy in `airport-copy.ts`', () => {
    // A component that spells its own sentences would drift from the tested vocabulary.
    const table = read(`${AIRPORTS_DIR}/NodeTable.tsx`);
    expect(table).toContain("from '@/components/console/airports/airport-copy'");
    for (const sentence of [
      'No node matches these filters',
      'These nodes need the egress core',
      'This airport has no nodes yet',
    ]) {
      expect(table, sentence).not.toContain(sentence);
    }
    expect(read(`${AIRPORTS_DIR}/AirportListTable.tsx`)).not.toContain('No airports yet');
  });
});

describe('the airport surface stays inside the file-size thresholds', () => {
  it('keeps every component file under 300 lines and the panel orchestrator under 1000', () => {
    const long: string[] = [];
    for (const file of SURFACE) {
      if (!file.startsWith(AIRPORTS_DIR)) continue;
      const lines = lineCount(file);
      // `AirportsPanel.tsx` holds the page gate plus every orchestration hook of the page,
      // so it gets the project's file ceiling; a single component module gets 300. The pure
      // decision layers (`airport-copy.ts`, `node-form.ts`) are modules, not components.
      const isComponent = file.endsWith('.tsx');
      const limit = file.endsWith('AirportsPanel.tsx') ? 1000 : isComponent ? 300 : 1000;
      if (lines > limit) long.push(`${file}: ${lines} > ${limit}`);
    }
    expect(long).toEqual([]);
  });

  it('keeps every component function of the page under 300 lines', () => {
    const source = read(`${AIRPORTS_DIR}/AirportsPanel.tsx`);
    const starts = [...source.matchAll(/^(?:export )?function (\w+)/gm)].map((match) => ({
      name: match[1] ?? '',
      index: match.index ?? 0,
    }));
    const oversized = starts
      .map((entry, position) => {
        const end = starts[position + 1]?.index ?? source.length;
        const lines = source.slice(entry.index, end).split('\n').length;
        return { name: entry.name, lines };
      })
      .filter((entry) => entry.lines > 300);
    expect(oversized).toEqual([]);
    // The exported page shell is the only entry point and it stays tiny.
    expect(starts.map((entry) => entry.name)).toContain('AirportsPanel');
  });

  it('keeps the pure decision layer out of the components', () => {
    const copy = read(`${AIRPORTS_DIR}/airport-copy.ts`);
    const form = read(`${AIRPORTS_DIR}/node-form.ts`);
    const queue = read(`${AIRPORTS_DIR}/node-test-queue.ts`);
    for (const source of [copy, form, queue]) {
      expect(source).not.toMatch(/from 'react'/);
      expect(source).not.toMatch(/className=/);
      expect(source).not.toContain("'use client'");
    }
  });

  it('never reaches `src/lib` and never builds its own request', () => {
    for (const file of SURFACE) {
      const source = read(file);
      expect(source, `${file} imports the gateway kernel`).not.toMatch(/from\s+['"]@\/lib/);
      expect(source, `${file} calls fetch()`).not.toMatch(/\bfetch\(/);
    }
  });
});
