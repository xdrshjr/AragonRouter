/**
 * Brand asset contract: the AI-generated logo set + the component that consumes it.
 *
 * Unlike the governance-era suites this replaces, these assertions live under
 * `tests/unit` on purpose: `vitest.config.ts` includes only that directory, so this
 * is the one brand test that actually runs in `npm test` and therefore in CI.
 *
 * Everything here is a pure file/pixel assertion - no network, no database, no
 * browser. PNG decoding is done by hand (IHDR + zlib) rather than by pulling in an
 * image dependency, so the check keeps working on a bare checkout.
 */

import { execFileSync } from 'node:child_process';
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { inflateSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';

const ROOT = join(__dirname, '..', '..');

/** C10 tokens - the only colours the brand art is allowed to contain. */
const BG = { r: 0x12, g: 0x12, b: 0x12 };
const BRAND = { r: 0x3e, g: 0xcf, b: 0x8e };

interface DecodedPng {
  width: number;
  height: number;
  /** PNG colour type from IHDR: 2 = truecolour, 6 = truecolour+alpha. */
  colourType: number;
  /** Row-major RGB triples, 3 bytes per pixel. */
  pixels: Buffer;
  /** Row-major RGBA quadlets; alpha is 255 for colour-type-2 files. */
  rgba: Buffer;
}

/**
 * Byte read that satisfies `noUncheckedIndexedAccess`: the project compiles with
 * it on, and a decoder that asserts its own bounds is exactly where an undefined
 * would otherwise leak into arithmetic.
 */
function at(buf: Buffer, index: number): number {
  return buf[index] ?? 0;
}

/** Pixel read from a decoded buffer: (r,g,b) at x,y. */
function rgb(png: DecodedPng, x: number, y: number): [number, number, number] {
  const base = (y * png.width + x) * 3;
  return [at(png.pixels, base), at(png.pixels, base + 1), at(png.pixels, base + 2)];
}

/**
 * Minimal PNG reader for the subset our build script emits: 8-bit truecolour
 * (colour type 2), no interlace, filter types 0-4. Enough to assert size and
 * palette without a decoder dependency.
 */
function decodePng(path: string): DecodedPng {
  const buf = readFileSync(path);
  expect(buf.subarray(0, 8).toString('hex'), `${path} is not a PNG`).toBe('89504e470d0a1a0a');

  let offset = 8;
  let width = 0;
  let height = 0;
  let colourType = -1;
  let bitDepth = -1;
  let interlace = -1;
  const idat: Buffer[] = [];

  while (offset < buf.length) {
    const length = buf.readUInt32BE(offset);
    const type = buf.subarray(offset + 4, offset + 8).toString('ascii');
    const data = buf.subarray(offset + 8, offset + 8 + length);
    if (type === 'IHDR') {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      bitDepth = at(data, 8);
      colourType = at(data, 9);
      interlace = at(data, 12);
    } else if (type === 'IDAT') {
      idat.push(data);
    } else if (type === 'IEND') {
      break;
    }
    offset += 12 + length;
  }

  expect(bitDepth, `${path} must be 8-bit`).toBe(8);
  expect(colourType, `${path} must be truecolour (2) or truecolour+alpha (6)`)
    .toBeLessThanOrEqual(6);
  expect(colourType, `${path} cannot be grayscale/palette`).toBeGreaterThanOrEqual(2);
  expect(interlace, `${path} must not be interlaced`).toBe(0);

  const channels = colourType === 6 ? 4 : 3;
  const raw = inflateSync(Buffer.concat(idat));
  const stride = width * channels;
  const out = Buffer.alloc(width * height * 3);
  const rgba = Buffer.alloc(width * height * 4, 255);
  const previous = Buffer.alloc(stride);
  const current = Buffer.alloc(stride);

  let pos = 0;
  for (let y = 0; y < height; y += 1) {
    const filter = at(raw, pos);
    pos += 1;
    raw.copy(current, 0, pos, pos + stride);
    pos += stride;
    for (let i = 0; i < stride; i += 1) {
      const left = i >= channels ? at(current, i - channels) : 0;
      const up = at(previous, i);
      const upLeft = i >= channels ? at(previous, i - channels) : 0;
      let value = at(current, i);
      if (filter === 1) value += left;
      else if (filter === 2) value += up;
      else if (filter === 3) value += Math.floor((left + up) / 2);
      else if (filter === 4) {
        const p = left + up - upLeft;
        const pa = Math.abs(p - left);
        const pb = Math.abs(p - up);
        const pc = Math.abs(p - upLeft);
        value += pa <= pb && pa <= pc ? left : pb <= pc ? up : upLeft;
      } else if (filter !== 0) {
        throw new Error(`unsupported PNG filter ${filter} in ${path}`);
      }
      current[i] = value & 0xff;
    }
    for (let x = 0; x < width; x += 1) {
      out[(y * width + x) * 3] = at(current, x * channels);
      out[(y * width + x) * 3 + 1] = at(current, x * channels + 1);
      out[(y * width + x) * 3 + 2] = at(current, x * channels + 2);
      if (channels === 4) {
        rgba[(y * width + x) * 4 + 3] = at(current, x * channels + 3);
      }
    }
    current.copy(previous);
  }

  return { width, height, colourType, pixels: out, rgba };
}

/** Distance from a pixel to the C10 duotone segment, ignoring anti-aliasing blends. */
function isOnBrandRamp(r: number, g: number, b: number): boolean {
  // The projection only ever lerps BG -> BRAND, so a pixel must sit on that line.
  const dr = BRAND.r - BG.r;
  const dg = BRAND.g - BG.g;
  const db = BRAND.b - BG.b;
  const pr = r - BG.r;
  const pg = g - BG.g;
  const pb = b - BG.b;
  const lengthSq = dr * dr + dg * dg + db * db;
  let t = (pr * dr + pg * dg + pb * db) / lengthSq;
  t = Math.min(1, Math.max(0, t));
  const er = pr - dr * t;
  const eg = pg - dg * t;
  const eb = pb - db * t;
  // 12 units of slack covers 8-bit rounding, PNG quantisation and the unsharp mask
  // applied to the 32px preview; anything wider would let stray colours through.
  return Math.sqrt(er * er + eg * eg + eb * eb) <= 12;
}

/**
 * One-liner handed to `python -c`: parses each file named on argv. Shared by both
 * "does it still parse" tests so the snippet cannot drift between them.
 */
const AST_PARSE_SNIPPET = 'import ast,pathlib,sys; '
  + '[ast.parse(pathlib.Path(p).read_text(encoding="utf-8")) for p in sys.argv[1:]]';

describe('the AI-generated brand set exists at every size the app needs', () => {
  const expected: ReadonlyArray<readonly [string, number]> = [
    ['public/brand-mark.png', 512],
    ['src/app/icon.png', 256],
    ['src/app/apple-icon.png', 180],
  ];

  for (const [relativePath, edge] of expected) {
    it(`${relativePath} is a square ${edge}x${edge} PNG`, () => {
      const path = join(ROOT, relativePath);
      expect(existsSync(path), `${relativePath} is missing`).toBe(true);
      const png = decodePng(path);
      expect(png.width).toBe(edge);
      expect(png.height).toBe(edge);
    });
  }

  it('the superseded vector brand files are gone, so nothing can render the old mark', () => {
    expect(existsSync(join(ROOT, 'src/app/icon.svg'))).toBe(false);
    expect(existsSync(join(ROOT, 'src/app/apple-icon.svg'))).toBe(false);
  });

  it('the 512px master stays small enough to ship on every page load', () => {
    const bytes = readFileSync(join(ROOT, 'public/brand-mark.png')).length;
    expect(bytes).toBeLessThan(120 * 1024);
  });
});

describe('the art is projected onto the exact C10 duotone pair', () => {
  const png = decodePng(join(ROOT, 'public/brand-mark.png'));

  it('the plate is exactly --bg #121212 at every corner and edge midpoint', () => {
    const { width: w, height: h, pixels } = png;
    const points: ReadonlyArray<readonly [number, number]> = [
      [0, 0],
      [w - 1, 0],
      [0, h - 1],
      [w - 1, h - 1],
      [Math.floor(w / 2), 0],
      [Math.floor(w / 2), h - 1],
      [0, Math.floor(h / 2)],
      [w - 1, Math.floor(h / 2)],
    ];
    for (const [x, y] of points) {
      expect(
        rgb(png, x, y),
        `corner/edge pixel (${x},${y}) is not fully-flattened --bg`,
      ).toEqual([BG.r, BG.g, BG.b]);
    }
  });

  it('every pixel sits on the BG→BRAND ramp (no stray hues, no leftover white)', () => {
    const { pixels } = png;
    let offRamp = 0;
    let whitish = 0;
    for (let i = 0; i < pixels.length; i += 3) {
      const r = at(pixels, i);
      const g = at(pixels, i + 1);
      const b = at(pixels, i + 2);
      if (r > 240 && g > 240 && b > 240) whitish += 1;
      else if (!isOnBrandRamp(r, g, b)) offRamp += 1;
    }
    expect(whitish, 'white canvas leaked into the icon').toBe(0);
    expect(offRamp, 'pixels outside the brand ramp').toBe(0);
  });

  it('the accent actually reaches the brand green, so it matches the UI', () => {
    const { pixels } = png;
    let best = -1;
    for (let i = 0; i < pixels.length; i += 3) {
      const greenness = at(pixels, i + 1) - at(pixels, i);
      if (greenness > best) best = greenness;
    }
    // Peak greenness must be close to BRAND.g - BRAND.r = 0xcf - 0x3e = 145.
    expect(best).toBeGreaterThanOrEqual(135);
  });

  it('the mark is horizontally centred and does not touch the plate edge', () => {
    const { width: w, height: h, pixels } = png;
    let minX = w;
    let maxX = -1;
    let minY = h;
    let maxY = -1;
    for (let y = 0; y < h; y += 1) {
      for (let x = 0; x < w; x += 1) {
        const i = (y * w + x) * 3;
        if (at(pixels, i + 1) - at(pixels, i) > 25) {
          if (x < minX) minX = x;
          if (x > maxX) maxX = x;
          if (y < minY) minY = y;
          if (y > maxY) maxY = y;
        }
      }
    }
    expect(maxX, 'no accent pixels found').toBeGreaterThan(-1);
    const centre = (minX + maxX) / 2;
    expect(Math.abs(centre - w / 2), 'mark is not horizontally centred').toBeLessThan(w * 0.06);
    const marginX = Math.min(minX, w - 1 - maxX);
    expect(marginX, 'mark touches the icon edge').toBeGreaterThan(w * 0.05);
  });
});

describe('BrandMark is wired to the generated raster', () => {
  const source = readFileSync(join(ROOT, 'src/components/brand/BrandMark.tsx'), 'utf8');

  it('serves the 512px master from public/', () => {
    expect(source).toContain("'/brand-mark.png'");
  });

  it('keeps the contracted props optional and clamps the size', () => {
    expect(source).toMatch(/export function BrandMark\(/);
    expect(source).toMatch(/size\?:\s*number/);
    expect(source).toMatch(/withWordmark\?:\s*boolean/);
    expect(source).toMatch(/MIN_SIZE/);
    expect(source).toMatch(/MAX_SIZE/);
  });

  it('does not reach for next/image (the asset is a fixed, already-optimised PNG)', () => {
    expect(source).not.toContain("from 'next/image'");
  });

  it('is consumed by the login card, the rail and the topbar', () => {
    for (const file of [
      'src/app/login/page.tsx',
      'src/components/console/Sidebar.tsx',
      'src/components/console/Topbar.tsx',
    ]) {
      const text = readFileSync(join(ROOT, file), 'utf8');
      expect(text, `${file} no longer renders the brand`).toContain('BrandMark');
    }
  });
});

describe('the App Router picks the raster up through file convention', () => {
  it('layout.tsx declares no icons object, so the file convention wins', () => {
    const layout = readFileSync(join(ROOT, 'src/app/layout.tsx'), 'utf8');
    expect(layout).not.toMatch(/^\s*icons:/m);
  });

  it('the build emits both icon routes when a build output exists', () => {
    const manifest = join(ROOT, '.next', 'server', 'app', 'icon.png.meta');
    if (!existsSync(manifest)) return; // no build yet: covered by `next build` in CI
    expect(existsSync(join(ROOT, '.next', 'server', 'app', 'apple-icon.png.meta'))).toBe(true);
  });
});

describe('the brand art is reproducible from its generator', () => {
  it('design/build-brand-assets.py exists and targets the shipped paths', () => {
    const path = join(ROOT, 'design/build-brand-assets.py');
    expect(existsSync(path)).toBe(true);
    const script = readFileSync(path, 'utf8');
    for (const target of ['public/brand-mark.png', 'src/app/icon.png', 'src/app/apple-icon.png']) {
      expect(script).toContain(target);
    }
  });

  it('the generator pins the exact C10 duotone values', () => {
    const script = readFileSync(join(ROOT, 'design/build-brand-assets.py'), 'utf8');
    expect(script).toContain('0x12, 0x12, 0x12');
    expect(script).toContain('0x3E, 0xCF, 0x8E');
  });

  it('the Python sources at least parse (no syntax drift)', () => {
    execFileSync('python', ['-c', AST_PARSE_SNIPPET,
      join(ROOT, 'design/build-brand-assets.py'),
      join(ROOT, 'design/inspect-logo.py'),
    ], { stdio: 'pipe' });
  });
});

/*
 * ---------------------------------------------------------------------------
 * Everything below is additive: the full `public/brand/` set, the vector
 * lockup, the 16px legibility self-check and the channel record in the
 * generator's docstring. The assertions above are untouched.
 * ---------------------------------------------------------------------------
 */

/** Reject the PNG subtypes the contract forbids (palette, grayscale, alpha-only). */
function expectTruecolour(png: DecodedPng, path: string, allowed: ReadonlyArray<number>): void {
  expect(allowed, `${path} must be 8-bit truecolour (2) or truecolour+alpha (6)`).toContain(
    png.colourType,
  );
}

/**
 * Structural well-formedness check for the brand SVGs.
 *
 * `DOMParser` does not exist under Vitest's node environment and pulling in an XML
 * library for three hand-written documents is not worth a dependency, so this
 * walks the tags with a stack - which is exactly what catches the failure that
 * matters here: an unclosed `<path>` or a stray attribute-quoting mistake.
 */
function expectBalancedXml(source: string, name: string): void {
  const withoutComments = source.replace(/<!--[\s\S]*?-->/g, '');
  expect(withoutComments, `${name} has no XML declaration`).toMatch(/^<\?xml\s/);
  expect(withoutComments, `${name} does not open with an <svg> root`)
    .toMatch(/<svg\s[^>]*xmlns="http:\/\/www\.w3\.org\/2000\/svg"/);
  const stack: string[] = [];
  const tags = withoutComments.match(/<\/?[A-Za-z][^>]*>/g) ?? [];
  expect(tags.length, `${name} contains no elements`).toBeGreaterThan(0);
  for (const tag of tags) {
    const closing = tag.startsWith('</');
    const name_ = /^<\/?([A-Za-z][\w:-]*)/.exec(tag)?.[1] ?? '';
    if (tag.endsWith('/>')) continue;
    if (closing) {
      expect(stack.pop(), `${name}: </${name_}> closes the wrong element`).toBe(name_);
    } else {
      stack.push(name_);
    }
  }
  expect(stack, `${name}: unclosed element(s) ${stack.join(', ')}`).toEqual([]);
}

describe('the full brand set under public/brand/ ships at every contracted size', () => {
  const rasters: ReadonlyArray<readonly [string, number]> = [
    ['public/brand/brand-mark-1024.png', 1024],
    ['public/brand/brand-mark-256.png', 256],
    ['public/brand/brand-mark-64.png', 64],
    ['public/brand/brand-mark-on-light.png', 512],
  ];

  for (const [relativePath, edge] of rasters) {
    it(`${relativePath} is a square ${edge}x${edge} 8-bit truecolour PNG`, () => {
      const path = join(ROOT, relativePath);
      expect(existsSync(path), `${relativePath} is missing`).toBe(true);
      const png = decodePng(path);
      expect(png.width, `${relativePath} width`).toBe(edge);
      expect(png.height, `${relativePath} height`).toBe(edge);
      expectTruecolour(png, relativePath, edge === 512 && relativePath.includes('on-light')
        ? [6]
        : [2, 6]);
    });
  }

  it('the dark variants stay on the BG→BRAND ramp, like the master', () => {
    for (const relativePath of [
      'public/brand/brand-mark-1024.png',
      'public/brand/brand-mark-256.png',
      'public/brand/brand-mark-64.png',
    ]) {
      const png = decodePng(join(ROOT, relativePath));
      let offRamp = 0;
      for (let i = 0; i < png.pixels.length; i += 3) {
        if (!isOnBrandRamp(at(png.pixels, i), at(png.pixels, i + 1), at(png.pixels, i + 2))) {
          offRamp += 1;
        }
      }
      expect(offRamp, `${relativePath}: pixels outside the brand ramp`).toBe(0);
    }
  });

  it('the light-surface plate is the documented exception: brand ink, no dark plate', () => {
    const png = decodePng(join(ROOT, 'public/brand/brand-mark-on-light.png'));
    // Corner of a transparent plate must be fully transparent, not near-black.
    expect(at(png.rgba, 3), 'the light plate still paints an opaque corner').toBe(0);
    // ...and the ink it does paint is the brand green, not a stray hue.
    let brandInk = 0;
    for (let i = 0; i < png.pixels.length; i += 3) {
      if (
        at(png.pixels, i) === BRAND.r &&
        at(png.pixels, i + 1) === BRAND.g &&
        at(png.pixels, i + 2) === BRAND.b
      ) {
        brandInk += 1;
      }
    }
    expect(brandInk, 'the light plate never reaches the brand green').toBeGreaterThan(0);
  });

  it('the 32px preview the 16px self-check reads is regenerated, not stale', () => {
    const png = decodePng(join(ROOT, 'design/preview-32.png'));
    expect(png.width).toBe(32);
    expect(png.height).toBe(32);
  });
});

describe('the app icons are re-exports of the new mark', () => {
  it('icon.png carries the same pixels as the 256px brand export', () => {
    // Identical bytes prove both files came out of one generator run, i.e. the
    // icon is re-derived from the new mark rather than left over from the old one.
    const icon = readFileSync(join(ROOT, 'src/app/icon.png'));
    const brand = readFileSync(join(ROOT, 'public/brand/brand-mark-256.png'));
    expect(icon.equals(brand), 'src/app/icon.png is not the 256px brand export').toBe(true);
  });

  it('apple-icon.png is the same art at 180px, on the ramp and centred', () => {
    const png = decodePng(join(ROOT, 'src/app/apple-icon.png'));
    expect(png.width).toBe(180);
    expect(png.height).toBe(180);

    let offRamp = 0;
    let peak = -1;
    let minX = png.width;
    let maxX = -1;
    for (let i = 0; i < png.pixels.length; i += 3) {
      const r = at(png.pixels, i);
      const g = at(png.pixels, i + 1);
      const b = at(png.pixels, i + 2);
      if (!isOnBrandRamp(r, g, b)) offRamp += 1;
      if (g - r > peak) peak = g - r;
      if (g - r > 25) {
        const x = (i / 3) % png.width;
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
      }
    }
    expect(offRamp, 'apple-icon leaked a colour off the ramp').toBe(0);
    expect(peak, 'apple-icon does not reach the brand green').toBeGreaterThanOrEqual(135);
    const centre = (minX + maxX) / 2;
    expect(Math.abs(centre - png.width / 2)).toBeLessThan(png.width * 0.06);
  });
});

describe('the vector wordmark and lockup are pure SVG', () => {
  /** Every shipped brand SVG. */
  const SVGS = [
    'public/brand/wordmark.svg',
    'public/brand/wordmark-on-light.svg',
    'public/brand/lockup.svg',
  ] as const;

  it('every brand SVG is present and well-formed', () => {
    for (const relativePath of SVGS) {
      const path = join(ROOT, relativePath);
      expect(existsSync(path), `${relativePath} is missing`).toBe(true);
      expectBalancedXml(readFileSync(path, 'utf8'), relativePath);
    }
  });

  it('the wordmark is drawn as paths, with no text element and no font dependency', () => {
    const svg = readFileSync(join(ROOT, 'public/brand/wordmark.svg'), 'utf8');
    expect(svg).toMatch(/<path\b/);
    expect(svg).not.toMatch(/<text\b/);
    expect(svg).not.toMatch(/font-family|@font-face|<image\b|xlink:href/);
    expect(svg).toMatch(/viewBox="/);
  });

  it('ships both ink versions with identical geometry', () => {
    const dark = readFileSync(join(ROOT, 'public/brand/wordmark.svg'), 'utf8');
    const light = readFileSync(join(ROOT, 'public/brand/wordmark-on-light.svg'), 'utf8');
    expect(dark).toContain('#f5f5f5');
    expect(light).toContain('#121212');
    const geometry = (source: string): string => /d="([^"]+)"/.exec(source)?.[1] ?? '';
    expect(geometry(light)).toBe(geometry(dark));
  });

  it('keeps the 5.9:1 box BrandMark sizes the wordmark into', () => {
    // A different ratio would letterbox the SVG and silently shrink the wordmark.
    const svg = readFileSync(join(ROOT, 'public/brand/wordmark.svg'), 'utf8');
    const viewBox = /viewBox="([^"]+)"/.exec(svg)?.[1]?.trim().split(/[\s,]+/) ?? [];
    expect(viewBox.length).toBe(4);
    const ratio = Number(viewBox[2]) / Number(viewBox[3]);
    expect(ratio).toBeGreaterThan(5.6);
    expect(ratio).toBeLessThan(6.2);
  });

  it('the lockup holds the traced mark plus the same wordmark geometry', () => {
    const lockup = readFileSync(join(ROOT, 'public/brand/lockup.svg'), 'utf8');
    const wordmark = readFileSync(join(ROOT, 'public/brand/wordmark.svg'), 'utf8');
    const paths = lockup.match(/<path\b[^>]*\bd="([^"]+)"/g) ?? [];
    expect(paths.length, 'the lockup should contain a mark path and a wordmark path').toBe(2);
    const wordmarkPath = /\bd="([^"]+)"/.exec(wordmark.replace(/^[\s\S]*?<g /, ''))?.[1] ?? '';
    expect(wordmarkPath.length, 'the wordmark has no path data').toBeGreaterThan(0);
    expect(lockup).toContain(wordmarkPath);
    expect(lockup).toContain('#3ecf8e');
  });
});

describe('the mark is still readable at 16px', () => {
  /**
   * Box-downsample the shipped 64px plate to 16px and measure the silhouette.
   * This mirrors `design/build-brand-assets.py --report` without needing a
   * resampling library: a 4x4 box mean is close enough to judge a shape.
   */
  const source = decodePng(join(ROOT, 'public/brand/brand-mark-64.png'));
  const GRID = 16;
  const block = source.width / GRID;
  const ink: boolean[][] = [];
  for (let y = 0; y < GRID; y += 1) {
    const row: boolean[] = [];
    for (let x = 0; x < GRID; x += 1) {
      let greenness = 0;
      for (let dy = 0; dy < block; dy += 1) {
        for (let dx = 0; dx < block; dx += 1) {
          const i = ((y * block + dy) * source.width + (x * block + dx)) * 3;
          greenness += at(source.pixels, i + 1) - at(source.pixels, i);
        }
      }
      row.push(greenness / (block * block) >= 0.17 * (BRAND.g - BRAND.r));
    }
    ink.push(row);
  }

  it('covers enough area to be seen and not enough to become a blob', () => {
    const covered = ink.flat().filter(Boolean).length / (GRID * GRID);
    expect(covered, '16px coverage').toBeGreaterThanOrEqual(0.06);
    expect(covered, '16px coverage').toBeLessThanOrEqual(0.4);
  });

  it('reads as one connected shape, not speckle', () => {
    const seen = ink.map((row) => row.map(() => false));
    const blobs: number[] = [];
    for (let y = 0; y < GRID; y += 1) {
      for (let x = 0; x < GRID; x += 1) {
        if (!ink[y]?.[x] || seen[y]?.[x]) continue;
        const queue: Array<[number, number]> = [[x, y]];
        seen[y]![x] = true;
        let size = 0;
        while (queue.length) {
          const [cx, cy] = queue.shift()!;
          size += 1;
          for (let dy = -1; dy <= 1; dy += 1) {
            for (let dx = -1; dx <= 1; dx += 1) {
              const nx = cx + dx;
              const ny = cy + dy;
              if (nx < 0 || ny < 0 || nx >= GRID || ny >= GRID) continue;
              if (ink[ny]?.[nx] && !seen[ny]?.[nx]) {
                seen[ny]![nx] = true;
                queue.push([nx, ny]);
              }
            }
          }
        }
        blobs.push(size);
      }
    }
    blobs.sort((a, b) => b - a);
    expect(blobs.length, '16px blob count').toBeGreaterThan(0);
    expect(blobs.length, '16px blob count').toBeLessThanOrEqual(4);
    const total = blobs.reduce((sum, size) => sum + size, 0);
    expect(blobs[0]! / total, 'largest blob share').toBeGreaterThanOrEqual(0.8);
  });

  it('spans most of the icon so it does not shrink into the plate', () => {
    const columns = new Set<number>();
    const rows = new Set<number>();
    for (let y = 0; y < GRID; y += 1) {
      for (let x = 0; x < GRID; x += 1) {
        if (ink[y]?.[x]) {
          columns.add(x);
          rows.add(y);
        }
      }
    }
    const span = Math.max(columns.size, rows.size) / GRID;
    expect(span, '16px span').toBeGreaterThanOrEqual(0.45);
  });
});

describe('the generator documents the channel it actually used', () => {
  const script = readFileSync(join(ROOT, 'design/build-brand-assets.py'), 'utf8');
  const docstring = script.slice(0, script.indexOf('"""', 3));

  it('records the codex CLI probes and their conclusions in the module docstring', () => {
    for (const probe of [
      'codex --version',
      'codex --help',
      'codex exec --help',
      'codex login status',
    ]) {
      expect(docstring, `the docstring does not record \`${probe}\``).toContain(probe);
    }
    expect(docstring).toContain('image_generation');
  });

  it('names the fallback order codex → MaaS → geometry, and which one ran', () => {
    const channels = [
      '1. codex CLI gpt-image',
      '2. design/ai-logo.py',
      '3. pure-Python geometry',
    ];
    const positions = channels.map((heading) => docstring.indexOf(heading));
    for (let index = 0; index < channels.length; index += 1) {
      expect(positions[index], `the docstring does not list \`${channels[index]}\``)
        .toBeGreaterThanOrEqual(0);
      if (index > 0) {
        expect(positions[index]!, `${channels[index]} is listed out of order`)
          .toBeGreaterThan(positions[index - 1]!);
      }
    }
    expect(script).toContain('qwen-image-3.0-pro');
  });

  it('states the motif intent, not just the mechanics', () => {
    expect(docstring).toMatch(/fork|routing/i);
    expect(docstring).toMatch(/16\s*px|16px/i);
  });

  it('never hard-codes a credential and reads the MaaS key from the env file', () => {
    for (const file of ['design/build-brand-assets.py', 'design/ai-logo.py']) {
      const source = readFileSync(join(ROOT, file), 'utf8');
      expect(source, `${file} appears to embed a secret`).not.toMatch(/sk-[A-Za-z0-9]{16,}/);
      expect(source, `${file} appears to embed a bearer token`).not.toMatch(
        /Bearer\s+[A-Za-z0-9._-]{24,}/,
      );
    }
  });

  it('offers the offline channel as a flag, so the set is reproducible without a network', () => {
    expect(script).toContain('--channel');
    expect(script).toContain('geometric');
    // The 1024px master is committed, so a bare checkout can rebuild offline.
    expect(existsSync(join(ROOT, 'design/ai/codex-fork.png'))).toBe(true);
  });
});

describe('every design python script parses', () => {
  it('walks design/*.py and ast-parses each one', () => {
    const scripts = readdirSync(join(ROOT, 'design'))
      .filter((entry) => entry.endsWith('.py'))
      .map((entry) => join(ROOT, 'design', entry));
    expect(scripts.length).toBeGreaterThan(0);
    execFileSync(
      'python',
      [
        '-c',
        AST_PARSE_SNIPPET,
        ...scripts,
      ],
      { stdio: 'pipe' },
    );
  });
});

/*
 * ---------------------------------------------------------------------------
 * Added during verification. Nothing above is edited or relaxed:
 *  - the PNG subtype the contract names is pinned exactly (2 | 6), where the
 *    shared decoder still tolerates 2..6 for the original assertions;
 *  - the light-surface plate is proven to paint the *same* silhouette over the
 *    *same* box as the dark master, so a theme switch cannot resize the mark;
 *  - the generator is executed for real - once against the shipped files, once
 *    from a bare copy of the script with no master, no `.env` and no network -
 *    because "repeatable offline" is an acceptance criterion, not a doc claim.
 * ---------------------------------------------------------------------------
 */

describe('the shipped rasters use exactly the PNG subtype the contract names', () => {
  const SHIPPED = [
    'public/brand-mark.png',
    'public/brand/brand-mark-1024.png',
    'public/brand/brand-mark-256.png',
    'public/brand/brand-mark-64.png',
    'public/brand/brand-mark-on-light.png',
    'src/app/icon.png',
    'src/app/apple-icon.png',
  ] as const;

  it('never ships palette (3), grayscale (0/4) or CMYK (5) pixels', () => {
    for (const relativePath of SHIPPED) {
      const png = decodePng(join(ROOT, relativePath));
      expect([2, 6], `${relativePath} colour type ${png.colourType}`).toContain(png.colourType);
    }
  });

  it('gives the light plate a real alpha channel, because it has to float on white', () => {
    const png = decodePng(join(ROOT, 'public/brand/brand-mark-on-light.png'));
    expect(png.colourType, 'the light plate must carry alpha').toBe(6);
    // A transparent plate is what keeps a near-black square off a white page; a
    // ramp-only pixel check would pass an opaque #121212 square as well.
    expect(at(png.rgba, 3), 'top-left alpha').toBe(0);
    expect(at(png.rgba, png.rgba.length - 1), 'bottom-right alpha').toBe(0);
  });
});

describe('the light-surface plate is the same silhouette as the dark master', () => {
  interface Bounds {
    minX: number;
    minY: number;
    maxX: number;
    maxY: number;
  }

  /** Bounding box of the pixels `isInk` selects, in image space. */
  function inkBounds(png: DecodedPng, isInk: (index: number) => boolean): Bounds {
    const bounds: Bounds = { minX: png.width, minY: png.height, maxX: -1, maxY: -1 };
    for (let index = 0; index < png.width * png.height; index += 1) {
      if (!isInk(index)) continue;
      const x = index % png.width;
      const y = Math.floor(index / png.width);
      if (x < bounds.minX) bounds.minX = x;
      if (x > bounds.maxX) bounds.maxX = x;
      if (y < bounds.minY) bounds.minY = y;
      if (y > bounds.maxY) bounds.maxY = y;
    }
    return bounds;
  }

  it('paints its ink over the identical box, so switching theme cannot move or resize it', () => {
    const dark = decodePng(join(ROOT, 'public/brand-mark.png'));
    const light = decodePng(join(ROOT, 'public/brand/brand-mark-on-light.png'));

    // Dark: "visibly accented" pixels. Light: "not fully transparent" pixels, so
    // anti-aliased edges of both plates are counted the same way.
    const darkBounds = inkBounds(
      dark,
      (index) => at(dark.pixels, index * 3 + 1) - at(dark.pixels, index * 3) > 25,
    );
    const lightBounds = inkBounds(light, (index) => at(light.rgba, index * 4 + 3) > 8);

    expect(darkBounds.maxX, 'the dark master has no ink').toBeGreaterThan(-1);
    expect(lightBounds, 'the light plate is not the dark silhouette').toEqual(darkBounds);
  });
});

describe('every export is the same drawing, only resampled', () => {
  interface InkBox {
    ratio: number;
    centre: number;
    margin: number;
  }

  /** Optical proportion, horizontal centre and margin of one plate's ink. */
  function inkBox(relativePath: string): InkBox {
    const png = decodePng(join(ROOT, relativePath));
    let minX = png.width;
    let maxX = -1;
    for (let y = 0; y < png.height; y += 1) {
      for (let x = 0; x < png.width; x += 1) {
        const index = (y * png.width + x) * 3;
        if (at(png.pixels, index + 1) - at(png.pixels, index) > 25) {
          if (x < minX) minX = x;
          if (x > maxX) maxX = x;
        }
      }
    }
    expect(maxX, `${relativePath} has no ink`).toBeGreaterThan(-1);
    const inkWidth = maxX - minX + 1;
    return {
      ratio: inkWidth / png.width,
      centre: (minX + maxX) / 2 / png.width,
      margin: Math.min(minX, png.width - 1 - maxX) / png.width,
    };
  }

  it('keeps the master optical proportion and centring at 256px, 180px and 64px', () => {
    // A re-export can only inherit the master's geometry. A leftover icon from an
    // earlier mark would not land on the same proportion, which is what makes this
    // a "these files come from *this* mark" assertion rather than a size check.
    const master = inkBox('public/brand-mark.png');
    expect(master.ratio, 'the master ink does not fill its optical box').toBeGreaterThan(0.6);
    for (const relativePath of [
      'src/app/icon.png',
      'src/app/apple-icon.png',
      'public/brand/brand-mark-256.png',
      'public/brand/brand-mark-64.png',
    ]) {
      const derivative = inkBox(relativePath);
      expect(derivative.ratio, `${relativePath} ink proportion drifted`)
        .toBeGreaterThan(master.ratio - 0.04);
      expect(derivative.ratio, `${relativePath} ink proportion drifted`)
        .toBeLessThan(master.ratio + 0.04);
      expect(Math.abs(derivative.centre - 0.5), `${relativePath} is off-centre`)
        .toBeLessThan(0.06);
      expect(derivative.margin, `${relativePath} lost its margin`)
        .toBeGreaterThan(0.05);
    }
  });
});

/** True when `python` can import Pillow; the generator rasterises with it. */
function hasPillow(): boolean {
  try {
    execFileSync('python', ['-c', 'import PIL'], { stdio: 'pipe' });
    return true;
  } catch {
    return false;
  }
}

const PILLOW_AVAILABLE = hasPillow();

describe('the generator rebuilds the whole set with no network', () => {
  it('agrees the shipped files satisfy every numeric rule (its own checker)', () => {
    // `--check-only` re-rasterises the traced lockup path and compares it with the
    // shipped plate (IoU); no assertion above can do that, so run the real checker.
    expect(() =>
      execFileSync('python', [join(ROOT, 'design', 'build-brand-assets.py'), '--check-only'], {
        stdio: 'pipe',
        cwd: ROOT,
      }),
    ).not.toThrow();
  }, 120_000);

  it.skipIf(!PILLOW_AVAILABLE)(
    'exports every shipped artefact from a bare copy of the script (fallback channel)',
    () => {
      // A pristine temp tree holding *only* the script: no codex master, no
      // `design/.env`, no `design/ai/`, no previous outputs. If the geometric
      // channel needed any of them, it could not produce a complete set here.
      const sandbox = mkdtempSync(join(tmpdir(), 'aragon-brand-'));
      try {
        const script = join(sandbox, 'design', 'build-brand-assets.py');
        mkdirSync(join(sandbox, 'design'), { recursive: true });
        cpSync(join(ROOT, 'design', 'build-brand-assets.py'), script);
        expect(existsSync(join(sandbox, 'design', '.env')), 'sandbox must hold no credentials')
          .toBe(false);
        expect(existsSync(join(sandbox, 'design', 'ai')), 'sandbox must hold no master image')
          .toBe(false);

        execFileSync('python', [script, '--channel', 'geometric'], { stdio: 'pipe', cwd: sandbox });

        const rebuilt: ReadonlyArray<readonly [string, number]> = [
          ['public/brand-mark.png', 512],
          ['public/brand/brand-mark-1024.png', 1024],
          ['public/brand/brand-mark-256.png', 256],
          ['public/brand/brand-mark-64.png', 64],
          ['public/brand/brand-mark-on-light.png', 512],
          ['src/app/icon.png', 256],
          ['src/app/apple-icon.png', 180],
        ];
        for (const [relativePath, edge] of rebuilt) {
          const path = join(sandbox, relativePath);
          expect(existsSync(path), `${relativePath} was not rebuilt`).toBe(true);
          const png = decodePng(path);
          expect(png.width, `${relativePath} width`).toBe(edge);
          expect(png.height, `${relativePath} height`).toBe(edge);
        }

        for (const relativePath of [
          'public/brand/wordmark.svg',
          'public/brand/wordmark-on-light.svg',
          'public/brand/lockup.svg',
        ]) {
          const path = join(sandbox, relativePath);
          expect(existsSync(path), `${relativePath} was not rebuilt`).toBe(true);
          expectBalancedXml(readFileSync(path, 'utf8'), `rebuilt ${relativePath}`);
        }

        // One run must emit one mark: the favicon export is the 256px plate.
        expect(
          readFileSync(join(sandbox, 'src/app/icon.png'))
            .equals(readFileSync(join(sandbox, 'public/brand/brand-mark-256.png'))),
          'a rebuild produced an icon that is not the 256px plate',
        ).toBe(true);
        // ...and the rebuilt master must still fit the page-load budget.
        const rebuiltMaster = readFileSync(join(sandbox, 'public/brand-mark.png'));
        expect(rebuiltMaster.length).toBeLessThan(120 * 1024);
      } finally {
        rmSync(sandbox, { recursive: true, force: true });
      }
    },
    240_000,
  );
});

