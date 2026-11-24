/**
 * brand-wire: the component layer consumes the new `public/brand/` asset set.
 *
 * The sibling `brand-assets.test.ts` (owned by the art work package) proves the
 * files exist and are painted on the C10 duotone ramp. This suite proves the
 * *wiring*: that `BrandMark` still honours C-BRANDMARK-PROPS, that it advertises
 * the 256/1024 candidates through `srcSet`, that it swaps to the light-surface
 * plate and wordmark, that the size clamp holds at its boundaries, and that all
 * three call sites still render it.
 *
 * Two techniques, on purpose:
 *  1. real rendering (no jsdom) via `react-dom/server`, so the assertions read the
 *     markup the browser will actually get - `srcSet`, `alt`, clamp results;
 *  2. source-text assertions for the contract literals (`'/brand-mark.png'`, no
 *     `next/image`, `MIN_SIZE` / `MAX_SIZE`), which is exactly what the art
 *     package's own test checks, kept in sync here instead of assumed.
 *
 * `renderToStaticMarkup` is called through a `globalThis.React` shim because the
 * unit runner transforms this project's `.tsx` with the classic JSX runtime while
 * `BrandMark` - correctly - does not import React itself (Next supplies it).
 * Installing the global keeps the suite node-only: no jsdom, no new dependency.
 */

import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { BrandMark, clampBrandSize } from '@/components/brand/BrandMark';

const ROOT = join(__dirname, '..', '..');

/** Contract literals from C-BRAND-ASSETS / C-BRANDMARK-PROPS. */
const SRC_ANCHOR = '/brand-mark.png';
const DARK_256 = '/brand/brand-mark-256.png';
const DARK_1024 = '/brand/brand-mark-1024.png';
const LIGHT_PLATE = '/brand/brand-mark-on-light.png';
const WORDMARK = '/brand/wordmark.svg';
const WORDMARK_LIGHT = '/brand/wordmark-on-light.svg';

/** Rendered markup of one `BrandMark`, with the classic-runtime shim applied. */
function renderBrand(props: { size?: number; withWordmark?: boolean }): string {
  (globalThis as unknown as { React: typeof React }).React = React;
  return renderToStaticMarkup(React.createElement(BrandMark, props));
}

/** The `<img>` tag carrying `marker`, with entities decoded for class matching. */
function imageTag(html: string, marker: string): string {
  const match = new RegExp(`<img[^>]*${marker}[^>]*>`).exec(html);
  if (!match) throw new Error(`no <img ${marker}> in markup: ${html}`);
  return match[0].replace(/&amp;/g, '&');
}

/** Attribute value of a single tag; empty string when absent. */
function attr(tag: string, name: string): string {
  const match = new RegExp(`\\s${name}="([^"]*)"`).exec(tag);
  return match?.[1] ?? '';
}

describe('BrandMark keeps the contracted shape (C-BRANDMARK-PROPS)', () => {
  const source = readFileSync(join(ROOT, 'src/components/brand/BrandMark.tsx'), 'utf8');

  it('still exports the function component with the two optional props', () => {
    expect(source).toMatch(/export function BrandMark\(/);
    expect(source).toMatch(/size\?:\s*number/);
    expect(source).toMatch(/withWordmark\?:\s*boolean/);
  });

  it('still clamps with MIN_SIZE / MAX_SIZE', () => {
    expect(source).toContain('MIN_SIZE');
    expect(source).toContain('MAX_SIZE');
    expect(source).toMatch(/Math\.min\(MAX_SIZE/);
    expect(source).toMatch(/Math\.max\(MIN_SIZE/);
  });

  it('keeps the stable /brand-mark.png src anchor', () => {
    expect(source).toContain(`'${SRC_ANCHOR}'`);
  });

  it('does not pull next/image in for a pre-sized public asset', () => {
    expect(source).not.toContain("from 'next/image'");
    expect(source).not.toContain('from "next/image"');
  });
});

describe('BrandMark advertises the shipped responsive candidates through srcSet', () => {
  it('lists all three tiers (256w / 512w / 1024w) with width descriptors', () => {
    const dark = imageTag(renderBrand({ size: 40 }), 'data-brand-plate="dark"');
    const srcSet = attr(dark, 'srcSet');
    expect(srcSet).toContain(DARK_256);
    expect(srcSet).toContain(DARK_1024);
    expect(srcSet).toContain('256w');
    expect(srcSet).toContain('512w');
    expect(srcSet).toContain('1024w');
    // The 512px tier is the master itself, so the srcSet never needs a 4th file.
    expect(srcSet.split(',')).toHaveLength(3);
    expect(srcSet).toContain(`${SRC_ANCHOR} 512w`);
  });

  it('keeps /brand-mark.png as the src fallback and sizes the candidate list', () => {
    const dark = imageTag(renderBrand({ size: 40 }), 'data-brand-plate="dark"');
    expect(attr(dark, 'src')).toBe(SRC_ANCHOR);
    expect(attr(dark, 'sizes')).toBe('40px');
  });

  it('serves the 512px plate from the light theme instead of the dark square', () => {
    const html = renderBrand({ size: 24 });
    const dark = imageTag(html, 'data-brand-plate="dark"');
    const light = imageTag(html, 'data-brand-plate="light"');

    expect(attr(light, 'src')).toBe(LIGHT_PLATE);
    // Exactly one plate is visible: the dark one hides under `html.light`, the
    // light one only appears there. That is what keeps a near-black square off a
    // white page without a JS theme hook (and without a first-paint flash).
    expect(attr(dark, 'class')).toContain('[.light_&]:hidden');
    expect(attr(light, 'class')).toContain('[.light_&]:block');
    expect(attr(light, 'class')).toContain('hidden');
  });

  it('gives every rendered plate a real alt attribute', () => {
    const html = renderBrand({ size: 20 });
    for (const marker of ['data-brand-plate="dark"', 'data-brand-plate="light"']) {
      const tag = imageTag(html, marker);
      expect(tag).toContain('alt=');
      expect(attr(tag, 'alt')).toBe('AragonRouter');
    }
  });
});

describe('BrandMark clamps the rendered edge to 12..256', () => {
  /** Width attribute of the dark plate for a requested size. */
  function widthFor(size: number): string {
    return attr(imageTag(renderBrand({ size }), 'data-brand-plate="dark"'), 'width');
  }

  it('defaults to 24px when no size is passed', () => {
    const html = renderBrand({});
    expect(attr(imageTag(html, 'data-brand-plate="dark"'), 'width')).toBe('24');
  });

  it('raises anything below the floor to MIN_SIZE', () => {
    expect(widthFor(1)).toBe('12');
    expect(widthFor(0)).toBe('12');
    expect(widthFor(-40)).toBe('12');
    expect(widthFor(11.4)).toBe('12');
  });

  it('keeps the exact boundaries', () => {
    expect(widthFor(12)).toBe('12');
    expect(widthFor(256)).toBe('256');
  });

  it('caps anything above the ceiling to MAX_SIZE', () => {
    expect(widthFor(257)).toBe('256');
    expect(widthFor(4096)).toBe('256');
  });

  it('rounds fractional sizes onto the pixel grid', () => {
    expect(widthFor(27.6)).toBe('28');
    expect(widthFor(28.4)).toBe('28');
  });

  it('falls back to the default for non-finite input instead of emitting NaN', () => {
    expect(clampBrandSize(Number.NaN)).toBe(24);
    expect(clampBrandSize(Number.POSITIVE_INFINITY)).toBe(24);
    expect(clampBrandSize(Number.NEGATIVE_INFINITY)).toBe(24);
    const html = renderBrand({ size: Number.NaN });
    expect(html).not.toContain('NaN');
  });

  it('keeps the declared clamp bounds in step with the source', () => {
    expect(clampBrandSize(1)).toBe(12);
    expect(clampBrandSize(10_000)).toBe(256);
  });
});

describe('the wordmark is vector, not a bitmap', () => {
  it('uses the shipped SVG wordmark for both surfaces', () => {
    const html = renderBrand({ size: 32, withWordmark: true });
    expect(attr(imageTag(html, 'data-brand-wordmark="dark"'), 'src')).toBe(WORDMARK);
    expect(attr(imageTag(html, 'data-brand-wordmark="light"'), 'src')).toBe(WORDMARK_LIGHT);
  });

  it('never falls back to a raster wordmark', () => {
    const html = renderBrand({ size: 32, withWordmark: true });
    for (const marker of ['data-brand-wordmark="dark"', 'data-brand-wordmark="light"']) {
      expect(attr(imageTag(html, marker), 'src')).toMatch(/\.svg$/);
    }
  });

  it('keeps the accessible name once when the wordmark is on', () => {
    const html = renderBrand({ size: 32, withWordmark: true });
    expect(html).toContain('sr-only');
    expect(html).toContain('AragonRouter');
    // The two decorative SVGs are hidden from assistive tech, so the mark alone
    // does not announce "AragonRouter" twice.
    expect(attr(imageTag(html, 'data-brand-plate="dark"'), 'aria-hidden')).toBe('true');
    expect(attr(imageTag(html, 'data-brand-wordmark="dark"'), 'aria-hidden')).toBe('true');
  });

  it('renders no wordmark by default', () => {
    const html = renderBrand({ size: 24 });
    expect(html).not.toContain('data-brand-wordmark');
  });
});

describe('the three consumer surfaces render BrandMark', () => {
  /** Files that must keep rendering the shared component (spec item 8). */
  const consumers: ReadonlyArray<readonly [string, string]> = [
    ['src/app/login/page.tsx', 'the login card'],
    ['src/components/console/Sidebar.tsx', 'the console rail'],
    ['src/components/console/Topbar.tsx', 'the topbar'],
  ];

  for (const [file, label] of consumers) {
    it(`${label} imports and renders it`, () => {
      const text = readFileSync(join(ROOT, file), 'utf8');
      expect(text).toContain("from '@/components/brand/BrandMark'");
      expect(text).toMatch(/<BrandMark\s/);
    });
  }

  it('侧栏只裁切字标，链接后的产品定义可自然换行', () => {
    const sidebar = readFileSync(join(ROOT, 'src/components/console/Sidebar.tsx'), 'utf8');
    const brand = /<Link href="\/"([^>]+)>\s*<BrandMark size=\{28\} withWordmark \/>/
      .exec(sidebar);
    expect(brand?.[1]).toContain('min-w-0');
    expect(brand?.[1]).toContain('overflow-hidden');
    // The lockup points at the marketing root, and its accessible name says where it goes;
    // `BrandMark`'s own wordmark still answers "who is this".
    expect(brand?.[1]).toContain("aria-label={t('shell.brand.home')}");
    const definition = /<\/Link>\s*<p className="([^"]+)">\{t\('shell\.product\.definition'\)\}/
      .exec(sidebar);
    expect(definition?.[1]).toContain('leading-4');
    expect(definition?.[1]).not.toMatch(/truncate|overflow-hidden|nowrap|line-clamp/);
  });

  it('the root layout keeps the brand out of an icons object (App Router convention)', () => {
    const layout = readFileSync(join(ROOT, 'src/app/layout.tsx'), 'utf8');
    expect(layout).not.toMatch(/^\s*icons:/m);
    // The one metadata brand slot reuses the same master the component anchors to.
    expect(layout).toContain(SRC_ANCHOR);
  });

  it('the root layout does not paint a dark browser chrome over the light theme', () => {
    const layout = readFileSync(join(ROOT, 'src/app/layout.tsx'), 'utf8');
    expect(layout).toContain("color: '#121212'");
    expect(layout).toContain("color: '#ffffff'");
  });
});

/*
 * ---------------------------------------------------------------------------
 * Added during verification: the seam between the two work packages.
 *
 * brand-wire decides *which* URLs to request; brand-art decides which files exist
 * and at what size. Nothing above closes that loop, so a renamed export or a
 * resized master would only surface as a broken image in the browser. These tests
 * render BrandMark and then walk the filesystem for every URL it emitted.
 * ---------------------------------------------------------------------------
 */

interface PngHeader {
  width: number;
  height: number;
  colourType: number;
  bitDepth: number;
  interlace: number;
}

/** IHDR-only PNG read: the facts the asset contract pins, without decoding pixels. */
function readPngHeader(path: string): PngHeader {
  const buf = readFileSync(path);
  expect(buf.subarray(0, 8).toString('hex'), `${path} is not a PNG`).toBe('89504e470d0a1a0a');
  expect(buf.subarray(12, 16).toString('ascii'), `${path} has no IHDR chunk`).toBe('IHDR');
  return {
    width: buf.readUInt32BE(16),
    height: buf.readUInt32BE(20),
    bitDepth: buf[24] ?? 0,
    colourType: buf[25] ?? 0,
    interlace: buf[28] ?? 0,
  };
}

/** Map a `/foo.png` URL onto its file under `public/`. */
function publicFile(url: string): string {
  return join(ROOT, 'public', url.replace(/^\//, ''));
}

/** Split a `srcSet` value into `[url, widthDescriptor]` pairs. */
function srcSetEntries(srcSet: string): Array<[string, number]> {
  return srcSet
    .split(',')
    .map((entry) => entry.trim())
    .filter(Boolean)
    .map((entry) => {
      const [url = '', descriptor = ''] = entry.split(/\s+/);
      return [url, Number(descriptor.replace(/w$/, ''))] as [string, number];
    });
}

describe('every URL BrandMark renders is a file brand-art actually shipped', () => {
  it('maps each srcSet candidate to a PNG whose pixel width equals its descriptor', () => {
    const srcSet = attr(imageTag(renderBrand({ size: 40 }), 'data-brand-plate="dark"'), 'srcSet');
    const candidates = srcSetEntries(srcSet);
    expect(candidates).toHaveLength(3);
    for (const [url, descriptor] of candidates) {
      expect(url, 'srcSet entry without a URL').not.toBe('');
      const path = publicFile(url);
      expect(existsSync(path), `${url} is advertised but missing from public/`).toBe(true);
      const header = readPngHeader(path);
      expect(header.width, `${url} does not match its ${descriptor}w descriptor`).toBe(descriptor);
      expect(header.height, `${url} is not square`).toBe(header.width);
      expect(header.bitDepth, `${url} is not 8-bit`).toBe(8);
      expect([2, 6], `${url} colour type ${header.colourType}`).toContain(header.colourType);
      expect(header.interlace, `${url} is interlaced`).toBe(0);
    }
  });

  it('keeps the src fallback and the light plate resolvable on disk', () => {
    const html = renderBrand({ size: 24 });
    for (const marker of ['data-brand-plate="dark"', 'data-brand-plate="light"']) {
      const url = attr(imageTag(html, marker), 'src');
      expect(existsSync(publicFile(url)), `${url} is advertised but missing`).toBe(true);
    }
  });

  it('ships both wordmark surfaces as self-contained SVG', () => {
    const html = renderBrand({ size: 32, withWordmark: true });
    for (const marker of ['data-brand-wordmark="dark"', 'data-brand-wordmark="light"']) {
      const url = attr(imageTag(html, marker), 'src');
      const path = publicFile(url);
      expect(existsSync(path), `${url} is advertised but missing`).toBe(true);
      const source = readFileSync(path, 'utf8');
      expect(source, `${url} is not a standalone SVG`).toMatch(/^<\?xml\s/);
      expect(source).toContain('xmlns="http://www.w3.org/2000/svg"');
      expect(source, `${url} depends on a font`).not.toMatch(/font-family|@font-face/);
      expect(source, `${url} is not vector geometry`).toMatch(/<path\b/);
    }
  });

  it('the light plate is a genuine RGBA variant, not a re-served dark square', () => {
    const dark = readPngHeader(publicFile(SRC_ANCHOR));
    const light = readPngHeader(publicFile(LIGHT_PLATE));
    expect(light.width, 'the light plate must match the master edge').toBe(dark.width);
    expect(light.height, 'the light plate must match the master edge').toBe(dark.height);
    expect(light.colourType, 'the light plate needs an alpha channel').toBe(6);
    expect(
      readFileSync(publicFile(LIGHT_PLATE)).equals(readFileSync(publicFile(SRC_ANCHOR))),
      'the light plate is a byte copy of the dark master, so light theme still shows a dark square',
    ).toBe(false);
  });

  it('covers the largest render at dpr 2, so MAX_SIZE never upscales', () => {
    const srcSet = attr(imageTag(renderBrand({ size: 256 }), 'data-brand-plate="dark"'), 'srcSet');
    const candidates = srcSetEntries(srcSet);
    const widths = candidates.map(([, width]) => width);
    // Duplicate width descriptors are a spec-level parse error: the browser then
    // throws the whole candidate list away and falls back to `src` at 512px.
    expect(new Set(widths).size, 'duplicate width descriptor in srcSet').toBe(widths.length);
    expect([...widths].sort((a, b) => a - b), 'unexpected candidate widths')
      .toEqual([256, 512, 1024]);
    // MAX_SIZE is 256 CSS px; at dpr 2 that needs a 512w-or-better candidate.
    expect(Math.max(...widths), 'no candidate covers 256px at dpr 2').toBeGreaterThanOrEqual(512);
    // The 512w entry must be the documented `src` anchor, not a fourth file.
    expect(candidates.find(([, width]) => width === 512)?.[0]).toBe(SRC_ANCHOR);
  });

  it('the Open Graph image the layout advertises is the master it claims to be', () => {
    // layout.tsx hard-codes 512x512 beside '/brand-mark.png'; a master regenerated
    // at another edge would make every link preview render at the wrong size.
    const layout = readFileSync(join(ROOT, 'src/app/layout.tsx'), 'utf8');
    const block = /images:\s*\[(?<block>[\s\S]*?)\]/.exec(layout)?.groups?.['block'] ?? '';
    expect(block, 'layout.tsx no longer advertises an OG image').toContain(`'${SRC_ANCHOR}'`);
    const declaredWidth = Number(/width:\s*(\d+)/.exec(block)?.[1] ?? 0);
    const declaredHeight = Number(/height:\s*(\d+)/.exec(block)?.[1] ?? 0);
    expect(declaredWidth, 'the OG width is not declared').toBeGreaterThan(0);
    const header = readPngHeader(publicFile(SRC_ANCHOR));
    expect(header.width, 'the OG width no longer matches the master').toBe(declaredWidth);
    expect(header.height, 'the OG height no longer matches the master').toBe(declaredHeight);
  });

  it('clips the wordmark instead of letting it overflow a narrow rail', () => {
    const html = renderBrand({ size: 28, withWordmark: true });
    // The wordmark group must be shrinkable *and* clipping, and the img itself
    // capped, or a 320px drawer pushes the nav out instead of truncating the lockup.
    const group = /<span class="([^"]*)"[^>]*>\s*<img[^>]*data-brand-wordmark="dark"/
      .exec(html)?.[1] ?? '';
    expect(group, 'the wordmark has no shrink/clip container').toContain('min-w-0');
    expect(group, 'the wordmark container does not clip').toContain('overflow-hidden');
    for (const marker of ['data-brand-wordmark="dark"', 'data-brand-wordmark="light"']) {
      expect(attr(imageTag(html, marker), 'class'), `${marker} cannot shrink`)
        .toContain('max-w-full');
    }
  });
});

describe('the per-theme plate swap is emitted by Tailwind, not just written as a class', () => {
  /** Absolute path of the local Tailwind CLI, when the dependency is installed. */
  const CLI = join(ROOT, 'node_modules', 'tailwindcss', 'lib', 'cli.js');

  it.skipIf(!existsSync(CLI))('compiles a .light rule for both plates and the wordmark', () => {
    // The swap is expressed as arbitrary selectors (`[.light_&]:hidden` /
    // `[.light_&]:block`). If Tailwind ever stops emitting them, *both* plates
    // render on *every* theme - a visible double-logo defect that no source-string
    // assertion above would catch.
    const workDir = mkdtempSync(join(tmpdir(), 'aragon-tailwind-'));
    const out = join(workDir, 'brand.css');
    try {
      execFileSync(
        process.execPath,
        [CLI, '-i', join(ROOT, 'src', 'app', 'globals.css'), '-o', out],
        { stdio: 'pipe', cwd: ROOT },
      );
      const css = readFileSync(out, 'utf8');
      const lightRules = (css.match(/\.light\s+[^{}]+\{[^}]*\}/g) ?? [])
        .filter((rule) => rule.includes('light_'));
      // Two utilities are used by four elements: Tailwind dedupes identical
      // arbitrary variants, so one `hidden` rule and one `block` rule is correct.
      expect(lightRules.length, 'Tailwind emitted no [.light_&] variants at all')
        .toBeGreaterThanOrEqual(2);
      expect(
        lightRules.some((rule) => /display:\s*none/.test(rule)),
        'nothing hides a plate under .light',
      ).toBe(true);
      expect(
        lightRules.some((rule) => /display:\s*block/.test(rule)),
        'nothing reveals a plate under .light',
      ).toBe(true);
    } finally {
      rmSync(workDir, { recursive: true, force: true });
    }
  }, 120_000);
});
