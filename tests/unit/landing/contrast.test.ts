/**
 * AC-124: every colour pair the landing page puts on screen clears WCAG AA.
 *
 * The values are parsed out of `src/app/globals.css` rather than copied here, so a token
 * change has to be re-checked instead of silently invalidating this test. The expected
 * ratios are the six pairs the design computed by hand; if the palette moves, one of these
 * numbers moves too and the failure says which pair.
 */

import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const root = process.cwd();
const CSS = fs.readFileSync(path.join(root, 'src/app/globals.css'), 'utf8');

/** Parse a `--token: #rrggbb` declaration out of one palette block. */
function token(block: string, name: string): string {
  const scope = CSS.slice(CSS.indexOf(block));
  const match = scope.match(new RegExp(`--${name}:\\s*(#[0-9a-fA-F]{3,8})`));
  if (!match) throw new Error(`token --${name} not found in ${block}`);
  const value = match[1];
  if (!value) throw new Error(`token --${name} matched nothing in ${block}`);
  return value;
}

const DARK = ':root {';
const LIGHT = 'html.light {';

/** Relative luminance per WCAG 2.1 §relative-luminance. */
function luminance(hex: string): number {
  const value = hex.replace('#', '');
  const full = value.length === 3 ? value.split('').map((c) => c + c).join('') : value;
  const channels = [0, 2, 4].map((offset) => Number.parseInt(full.slice(offset, offset + 2), 16) / 255);
  const [r, g, b] = channels.map((channel) =>
    channel <= 0.03928 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4,
  ) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** Contrast ratio per WCAG 2.1: (lighter + 0.05) / (darker + 0.05). */
function contrast(foreground: string, background: string): number {
  const a = luminance(foreground);
  const b = luminance(background);
  const lighter = Math.max(a, b);
  const darker = Math.min(a, b);
  return (lighter + 0.05) / (darker + 0.05);
}

interface Pair {
  label: string;
  foreground: string;
  background: string;
  expected: number;
}

const PAIRS: Pair[] = [
  {
    label: 'dark: text on bg',
    foreground: token(DARK, 'text'),
    background: token(DARK, 'bg'),
    expected: 16.0,
  },
  {
    label: 'dark: muted on bg',
    foreground: token(DARK, 'text-muted'),
    background: token(DARK, 'bg'),
    expected: 5.79,
  },
  {
    label: 'dark: brand on bg',
    foreground: token(DARK, 'brand'),
    background: token(DARK, 'bg'),
    expected: 9.39,
  },
  {
    label: 'dark: on-brand on brand',
    foreground: token(DARK, 'on-brand'),
    background: token(DARK, 'brand'),
    expected: 9.41,
  },
  {
    label: 'light: brand on white',
    foreground: token(LIGHT, 'brand'),
    background: token(LIGHT, 'bg'),
    expected: 5.83,
  },
  {
    label: 'light: muted on white',
    foreground: token(LIGHT, 'text-muted'),
    background: token(LIGHT, 'bg'),
    expected: 5.33,
  },
];

describe('AC-124: token contrast', () => {
  it.each(PAIRS)('$label is $expected:1', ({ foreground, background, expected }) => {
    expect(Number(contrast(foreground, background).toFixed(2))).toBeCloseTo(expected, 1);
  });

  it('clears 4.5:1 for every pair, in both themes', () => {
    const failures = PAIRS.filter((pair) => contrast(pair.foreground, pair.background) < 4.5).map(
      (pair) => pair.label,
    );
    expect(failures).toEqual([]);
  });

  it('clears 3:1 for the focus ring against the page background', () => {
    expect(contrast(token(DARK, 'brand'), token(DARK, 'bg'))).toBeGreaterThanOrEqual(3);
    expect(contrast(token(LIGHT, 'brand'), token(LIGHT, 'bg'))).toBeGreaterThanOrEqual(3);
  });

  it('is not fooled by a pair that should fail', () => {
    // If the maths above were wrong in the permissive direction, this would pass too.
    expect(contrast('#3a3a3a', '#121212')).toBeLessThan(4.5);
  });
});
