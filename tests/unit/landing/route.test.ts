/**
 * AC-106 / AC-126: `/` is a page, not a redirect, and the config still hardens responses.
 *
 * This file reads the configuration and the source text instead of starting a server: the
 * unit suite is a gate (`vitest.config.ts` includes `tests/unit/**` only), and a gate that
 * needs a running Next.js process is a gate nobody runs before pushing.
 */

import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import nextConfig from '../../../next.config';

const root = process.cwd();

function read(relative: string): string {
  return fs.readFileSync(path.join(root, relative), 'utf8');
}

describe('AC-106: the site root serves the landing page', () => {
  it('has no redirect whose source is `/`', async () => {
    const redirects = (await nextConfig.redirects?.()) ?? [];
    expect(redirects.filter((entry) => entry.source === '/')).toEqual([]);
  });

  it('keeps `src/app/page.tsx` and exports a default async component from it', () => {
    const source = read('src/app/page.tsx');
    expect(source).toMatch(/export default async function LandingPage\b/);
    expect(source).toMatch(/export async function generateMetadata\b/);
  });

  it('composes the ten landing components in one page file, in the order the story reads', () => {
    const source = read('src/app/page.tsx');
    // Header and footer bracket the page; the eight sections in between are one argument:
    // evidence (`benchmarks`), what it is made of (`hexagon`), how it happens (`rsi`), then
    // the platform, what can be counted, the way in, and the close.
    const order = [
      'LandingHeader',
      'LandingHero',
      'LandingBenchmarks',
      'LandingHexagon',
      'LandingRsi',
      'LandingPlatform',
      'LandingProof',
      'LandingQuickStart',
      'LandingClosing',
    ];
    let previous = -1;
    for (const component of order) {
      const tag = `<${component} t={t} />`;
      expect(source, component).toContain(tag);
      const position = source.indexOf(tag);
      expect(position, `${component} follows the one before it`).toBeGreaterThan(previous);
      previous = position;
    }
    // The footer additionally needs the resolved locale: its language switch has to know
    // which of the two is already active.
    expect(source).toContain('<LandingFooter t={t} locale={locale} />');
    // Ten components, and no eleventh smuggled in without this list knowing.
    expect(source.match(/<Landing[A-Za-z]+ t=\{t\} \/>/g)).toHaveLength(order.length);
  });
});

describe('AC-126: the removed redirect left no zombie behind', () => {
  it('still pins the three security headers and `poweredByHeader: false`', async () => {
    const headers = (await nextConfig.headers?.()) ?? [];
    const flat = headers.flatMap((entry) =>
      entry.headers.map((header) => `${header.key}: ${header.value}`),
    );
    expect(flat.join('\n')).toMatch(/X-Content-Type-Options: nosniff/);
    expect(flat.join('\n')).toMatch(/X-Frame-Options: DENY/);
    expect(flat.join('\n')).toMatch(/Referrer-Policy: no-referrer/);
    expect(nextConfig.poweredByHeader).toBe(false);
  });

  it('no longer claims the product has no marketing page', () => {
    const source = read('next.config.ts');
    expect(source.toLowerCase()).not.toContain('no marketing page');
    expect(source).not.toMatch(/source:\s*'\/'/);
  });

  it('does not leave an empty `redirects()` hook behind', () => {
    // A hook that always returns `[]` reads like a redirect someone commented out, and the
    // next person tries to "restore" it. The key is gone, not blanked.
    expect(read('next.config.ts')).not.toMatch(/async redirects\(/);
  });
});
