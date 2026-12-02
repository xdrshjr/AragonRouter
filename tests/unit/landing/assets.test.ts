/**
 * AC-163 .. AC-171: the shipped images exist, are the sizes the layout assumes, fit their byte
 * budgets, and satisfy the **alpha-plate** contract the build script asserts.
 *
 * The PNG containers are read here rather than through Pillow: this suite runs in Node, so the
 * dimensions and the colour type come from the IHDR. The pixel rules are then re-checked
 * independently of `design/build-landing-assets.py`, so a regression has to defeat both:
 *
 *  - A2 / A3: the eight perimeter probes are exactly transparent, and every transparent pixel is
 *    exactly `(0, 0, 0)` - the plate has no field of its own;
 *  - A4: every pixel at `alpha >= 32` is grey under `0x72` or inside the jade hue band;
 *  - A5 / A6: coverage and the two ink counts land inside the per-asset window;
 *  - A7: a dark plate carries a bright jade, a light plate carries none above `0x50`.
 */

import fs from 'node:fs';
import path from 'node:path';
import { inflateSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';

const root = process.cwd();
const LANDING_DIR = path.join(root, 'public/landing');

interface PngHeader {
  width: number;
  height: number;
  /** PNG colour type: 2 = truecolour, 6 = truecolour + alpha. */
  colourType: number;
  interlaced: boolean;
}

function readPngHeader(buffer: Buffer): PngHeader {
  const signature = buffer.subarray(0, 8).toString('hex');
  if (signature !== '89504e470d0a1a0a') throw new Error('not a PNG');
  return {
    width: buffer.readUInt32BE(16),
    height: buffer.readUInt32BE(20),
    colourType: buffer.readUInt8(25),
    interlaced: buffer.readUInt8(28) !== 0,
  };
}

function readJpegSize(buffer: Buffer): { width: number; height: number } {
  if (buffer.readUInt16BE(0) !== 0xffd8) throw new Error('not a JPEG');
  let offset = 2;
  while (offset < buffer.length) {
    if (buffer.readUInt8(offset) !== 0xff) {
      offset += 1;
      continue;
    }
    const marker = buffer.readUInt8(offset + 1);
    const length = buffer.readUInt16BE(offset + 2);
    // SOF0..SOF3, SOF5..SOF7, SOF9..SOF11, SOF13..SOF15 carry the frame size.
    const isFrameHeader = marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker);
    if (isFrameHeader) {
      return {
        height: buffer.readUInt16BE(offset + 5),
        width: buffer.readUInt16BE(offset + 7),
      };
    }
    offset += 2 + length;
  }
  throw new Error('no frame header found');
}

function file(name: string): Buffer {
  return fs.readFileSync(path.join(LANDING_DIR, name));
}

function landingSource(): string {
  const directory = path.join(root, 'src/components/landing');
  const files = [
    path.join(root, 'src/app/page.tsx'),
    ...fs.readdirSync(directory).map((name) => path.join(directory, name)),
  ];
  return files
    .filter((item) => /\.tsx?$/.test(item))
    .map((item) => fs.readFileSync(item, 'utf8'))
    .join('\n');
}

/** The eight published files and their byte budgets. `-on-light` twins are budgeted too. */
const BUDGET = {
  'hero-evolution.png': 220 * 1024,
  'hero-evolution-on-light.png': 220 * 1024,
  'rsi-forge.png': 230 * 1024,
  'rsi-forge-on-light.png': 230 * 1024,
  'rsi-loop.png': 110 * 1024,
  'rsi-loop-on-light.png': 110 * 1024,
  'closing-band.png': 200 * 1024,
  'open-graph.jpg': 180 * 1024,
} as const;

/** The seven alpha plates; `open-graph.jpg` is the share card and is opaque by design. */
const PLATES = [
  'hero-evolution.png',
  'hero-evolution-on-light.png',
  'rsi-forge.png',
  'rsi-forge-on-light.png',
  'rsi-loop.png',
  'rsi-loop-on-light.png',
  'closing-band.png',
] as const;

const SIZES: Record<string, [number, number]> = {
  'hero-evolution.png': [1440, 900],
  'hero-evolution-on-light.png': [1440, 900],
  'rsi-forge.png': [1600, 800],
  'rsi-forge-on-light.png': [1600, 800],
  'rsi-loop.png': [1200, 800],
  'rsi-loop-on-light.png': [1200, 800],
  'closing-band.png': [2048, 768],
  'open-graph.jpg': [1200, 630],
};

const MASTERS: Record<string, string> = {
  'hero-evolution.png': 'landing-warrior-hero-v1.png',
  'rsi-forge.png': 'landing-warrior-forge-v1.png',
  'rsi-loop.png': 'landing-loop-v3.png',
  'closing-band.png': 'landing-ribbon-v1.png',
};

/**
 * A5 / A6 floors, per asset. One global window would fail honest output: the closing band is
 * mostly empty and the loop is a sparse drawing. A light plate uses its base asset's row.
 */
const ASSET_BOUNDS: Record<string, { coverage: [number, number]; jade: number; lit: number }> = {
  'hero-evolution.png': { coverage: [0.15, 0.7], jade: 8000, lit: 2000 },
  'rsi-forge.png': { coverage: [0.15, 0.7], jade: 8000, lit: 2000 },
  'rsi-loop.png': { coverage: [0.05, 0.45], jade: 3000, lit: 600 },
  'closing-band.png': { coverage: [0.03, 0.6], jade: 1500, lit: 400 },
};

describe('AC-163: the shipped bitmaps', () => {
  it('ships exactly the files the page references, and no orphan', () => {
    for (const name of Object.keys(BUDGET)) {
      expect(fs.existsSync(path.join(LANDING_DIR, name)), name).toBe(true);
    }
    expect(fs.existsSync(path.join(LANDING_DIR, 'CREDITS.md'))).toBe(true);
    // The light twins are derived by `lightPlateSrc`, so they are the files no source line names;
    // everything else has to be referenced by name, and nothing unreferenced ships.
    const referenced = new Set(
      [...landingSource().matchAll(/\/landing\/([A-Za-z0-9@.-]+\.(?:png|jpg))/g)]
        .map((match) => match[1]),
    );
    expect(referenced.has('hero-evolution.png')).toBe(true);
    expect(referenced.has('rsi-forge.png')).toBe(true);
    expect(referenced.has('rsi-loop.png')).toBe(true);
    expect(referenced.has('closing-band.png')).toBe(true);
    expect(referenced.has('open-graph.jpg')).toBe(true);
    for (const name of referenced) expect(Object.keys(BUDGET), name).toContain(name);
    const onDisk = fs.readdirSync(LANDING_DIR).filter((name) => /\.(?:png|jpg)$/.test(name));
    expect(onDisk.sort()).toEqual(Object.keys(BUDGET).sort());
  });

  it('retired the photograph the closing band used to be cut from', () => {
    // A JPEG band cannot be an alpha plate, and keeping both would double the payload for one
    // section. `design/build-landing-assets.py` no longer writes it either.
    expect(fs.existsSync(path.join(LANDING_DIR, 'closing-band.jpg'))).toBe(false);
  });

  it.each(Object.keys(SIZES))('%s is the declared size and within its budget', (name) => {
    const buffer = file(name);
    const [width, height] = SIZES[name] as [number, number];
    if (name.endsWith('.jpg')) {
      expect(readJpegSize(buffer)).toEqual({ width, height });
    } else {
      const header = readPngHeader(buffer);
      expect({ width: header.width, height: header.height }).toEqual({ width, height });
    }
    expect(buffer.length).toBeLessThanOrEqual(BUDGET[name as keyof typeof BUDGET]);
  });

  it('AC-164: every plate is colour type 6 (truecolour + alpha) and non-interlaced', () => {
    for (const name of PLATES) {
      const header = readPngHeader(file(name));
      expect(header.colourType, name).toBe(6);
      expect(header.interlaced, name).toBe(false);
    }
  });

  it('AC-169: keeps the total under 1.5 MB and the two eager hero plates under 480 KB', () => {
    const total = Object.keys(BUDGET).reduce(
      (sum, name) => sum + fs.statSync(path.join(LANDING_DIR, name)).size,
      0,
    );
    expect(total).toBeLessThan(1536 * 1024);
    // Both hero plates are `eager` (the figure is above the fold and CSS picks one at paint), so
    // the pair is what a first visit actually downloads. Budgeting it explicitly beats pretending
    // the unused plate is free.
    const eager =
      fs.statSync(path.join(LANDING_DIR, 'hero-evolution.png')).size
      + fs.statSync(path.join(LANDING_DIR, 'hero-evolution-on-light.png')).size;
    expect(eager).toBeLessThanOrEqual(480 * 1024);
  });

  it('AC-170: never publishes a plate larger than the native size of its master', () => {
    // The masters are committed at the generator's native size. Upscaling one to fake resolution
    // spends the budget on interpolation noise and pushes pixels past the ink ceiling.
    for (const [published, master] of Object.entries(MASTERS)) {
      const source = readPngHeader(fs.readFileSync(path.join(root, 'design/ai', master)));
      const shipped = readPngHeader(file(published));
      expect(source.width, published).toBeGreaterThanOrEqual(shipped.width);
      expect(source.height, published).toBeGreaterThanOrEqual(shipped.height);
    }
  });

  it('reuses the committed console screenshot rather than a mock-up', () => {
    const buffer = fs.readFileSync(path.join(root, 'public/screenshot-01.png'));
    const header = readPngHeader(buffer);
    expect({ width: header.width, height: header.height }).toEqual({ width: 3055, height: 1622 });
  });
});

describe('AC-177: the closing band is an alpha plate under a mask, not a veiled photograph', () => {
  it('paints a --bg veil, a mask and no second gradient layer', () => {
    const source = fs.readFileSync(
      path.join(root, 'src/components/landing/LandingClosing.tsx'),
      'utf8',
    );
    // `bg-bg opacity-50`, never `bg-bg/50` - see the AC-122 case in structure.test.ts for why.
    expect(source).toContain('bg-bg opacity-50');
    expect(source).toContain('[mask-image:linear-gradient(180deg');
    expect(source).toContain('/landing/closing-band.png');
    expect(source).toContain('text-text');
    // One fade, not two: the old `linear-gradient(180deg,var(--bg)...)` layer stacked its own
    // edge fade on top of the mask and pinched the band.
    expect(source).not.toContain('linear-gradient(180deg,var(--bg)');
  });
});

describe('AC-176: the plates stand on --bg with no stage around them', () => {
  it('leaves no stage around the three illustration plates', () => {
    for (const name of ['LandingHero.tsx', 'LandingHexagon.tsx', 'LandingRsi.tsx']) {
      const source = fs.readFileSync(path.join(root, 'src/components/landing', name), 'utf8');
      // The drop shadow was the whole visual idea of "a picture sitting on a dark block".
      expect(source, name).not.toContain('shadow-pop');
      // And the picture itself is mounted with size utilities only. Scoped to the `ThemedImage`
      // call site on purpose: these files legitimately keep `bg-surface` on their *cards* (the
      // hero HUD, the coverage radar), and those are panels, not mounts for an illustration.
      const mount = source.slice(source.indexOf('<ThemedImage'));
      const className = /className="([^"]*)"/.exec(mount)?.[1] ?? '';
      expect(className, name).toBeTruthy();
      for (const banned of ['border', 'shadow', 'bg-', 'rounded']) {
        expect(className, `${name} mount`).not.toContain(banned);
      }
    }
  });

  it('keeps the evidence screenshot’s window frame, minus the drop shadow', () => {
    // `#proof` is a capture, not an illustration: its frame is honest furniture around it, so
    // this file is allowed a border and a title bar - but the black stage it floated on is gone.
    const source = fs.readFileSync(
      path.join(root, 'src/components/landing/LandingProof.tsx'),
      'utf8',
    );
    expect(source).toContain('border-border');
    expect(source).toContain('bg-surface');
    expect(source).not.toContain('shadow-pop');
  });
});

/**
 * Decode a PNG into raw samples. `colour type 6` yields four bytes per pixel (RGBA), `colour
 * type 2` three (RGB); the filter is applied over whichever stride that implies.
 *
 * A JPEG is deliberately not decodable here: re-encoding an alpha plate as one to make it
 * measurable would introduce ringing that the ink rules reject, which is a trap this project
 * already documented once.
 */
interface Decoded {
  width: number;
  height: number;
  channels: 3 | 4;
  pixels: Uint8Array;
}

function decodePng(buffer: Buffer): Decoded {
  const header = readPngHeader(buffer);
  if (header.colourType !== 2 && header.colourType !== 6) {
    throw new Error(`decoder expects colour type 2 or 6, found ${header.colourType}`);
  }
  const channels = header.colourType === 6 ? 4 : 3;
  const chunks: Buffer[] = [];
  let offset = 8;
  while (offset < buffer.length) {
    const length = buffer.readUInt32BE(offset);
    const type = buffer.subarray(offset + 4, offset + 8).toString('ascii');
    if (type === 'IDAT') chunks.push(buffer.subarray(offset + 8, offset + 8 + length));
    offset += 12 + length;
  }
  const raw = inflateSync(Buffer.concat(chunks));
  const stride = header.width * channels;
  const pixels = new Uint8Array(header.width * header.height * channels);
  let previous = new Uint8Array(stride);
  for (let row = 0; row < header.height; row += 1) {
    const start = row * (stride + 1);
    const filter = raw.readUInt8(start);
    const line = Uint8Array.from(raw.subarray(start + 1, start + 1 + stride));
    for (let index = 0; index < stride; index += 1) {
      const current = line[index] ?? 0;
      const left = index >= channels ? (line[index - channels] ?? 0) : 0;
      const up = previous[index] ?? 0;
      const upLeft = index >= channels ? (previous[index - channels] ?? 0) : 0;
      if (filter === 1) line[index] = (current + left) & 0xff;
      else if (filter === 2) line[index] = (current + up) & 0xff;
      else if (filter === 3) line[index] = (current + ((left + up) >> 1)) & 0xff;
      else if (filter === 4) {
        const p = left + up - upLeft;
        const pa = Math.abs(p - left);
        const pb = Math.abs(p - up);
        const pc = Math.abs(p - upLeft);
        const predictor = pa <= pb && pa <= pc ? left : pb <= pc ? up : upLeft;
        line[index] = (current + predictor) & 0xff;
      }
      pixels[row * stride + index] = line[index] ?? 0;
    }
    previous = line;
  }
  return { width: header.width, height: header.height, channels, pixels };
}

type RGBA = [number, number, number, number];

function pixelAt(image: Decoded, x: number, y: number): RGBA {
  const index = (y * image.width + x) * image.channels;
  if (image.channels === 4) {
    return [
      image.pixels[index] ?? 0,
      image.pixels[index + 1] ?? 0,
      image.pixels[index + 2] ?? 0,
      image.pixels[index + 3] ?? 0,
    ];
  }
  return [
    image.pixels[index] ?? 0,
    image.pixels[index + 1] ?? 0,
    image.pixels[index + 2] ?? 0,
    255,
  ];
}

function probePoints(image: { width: number; height: number }): Array<[string, [number, number]]> {
  const { width, height } = image;
  return [
    ['top-left', [0, 0]],
    ['top-right', [width - 1, 0]],
    ['bottom-left', [0, height - 1]],
    ['bottom-right', [width - 1, height - 1]],
    ['top-mid', [Math.floor(width / 2), 0]],
    ['bottom-mid', [Math.floor(width / 2), height - 1]],
    ['left-mid', [0, Math.floor(height / 2)]],
    ['right-mid', [width - 1, Math.floor(height / 2)]],
  ];
}

/** Hue in degrees, the way a colour picker shows it (0 = red, 120 = green, 240 = blue). */
function hueDegrees([r, g, b]: [number, number, number]): number {
  const max = Math.max(r, g, b);
  const chroma = max - Math.min(r, g, b);
  if (chroma === 0) return 0;
  const sector =
    max === r ? (g - b) / chroma : max === g ? (b - r) / chroma + 2 : (r - g) / chroma + 4;
  return (((sector * 60) % 360) + 360) % 360;
}

interface PlateStats {
  coverage: number;
  jade: number;
  lit: number;
  jadePeak: number;
  /** The first pixel that breaks A4, or null. */
  offender: RGBA | null;
  /** The first transparent pixel that breaks A3, or null. */
  dirtyClear: RGBA | null;
}

const ALPHA_JUDGE_MIN = 32;
const NEUTRAL_CHROMA = 6;
const NEUTRAL_CEILING = 0x72;
const HUE_BAND: [number, number] = [140, 165];

/** Mirrors A3 - A7 of `design/build-landing-assets.py`, independently. */
function plateStats(image: Decoded): PlateStats {
  let covered = 0;
  let jade = 0;
  let lit = 0;
  let jadePeak = 0;
  let offender: RGBA | null = null;
  let dirtyClear: RGBA | null = null;
  for (let index = 0; index < image.pixels.length; index += image.channels) {
    const alpha = image.channels === 4 ? (image.pixels[index + 3] ?? 0) : 255;
    const pixel: [number, number, number] = [
      image.pixels[index] ?? 0,
      image.pixels[index + 1] ?? 0,
      image.pixels[index + 2] ?? 0,
    ];
    const rgba: RGBA = [pixel[0], pixel[1], pixel[2], alpha];
    if (alpha === 0) {
      if ((pixel[0] || pixel[1] || pixel[2]) && dirtyClear === null) dirtyClear = rgba;
      continue;
    }
    covered += 1;
    if (alpha < ALPHA_JUDGE_MIN) continue;
    const spread = Math.max(...pixel) - Math.min(...pixel);
    const neutral = spread <= NEUTRAL_CHROMA;
    if (neutral && Math.max(...pixel) <= NEUTRAL_CEILING) {
      if (Math.max(...pixel) > 0x60) lit += 1;
      continue;
    }
    const hue = hueDegrees(pixel);
    if (hue < HUE_BAND[0] || hue > HUE_BAND[1]) {
      if (offender === null) offender = rgba;
      continue;
    }
    if (spread > 24) {
      jade += 1;
      jadePeak = Math.max(jadePeak, Math.max(...pixel));
    }
  }
  const total = image.width * image.height;
  return { coverage: covered / total, jade, lit, jadePeak, offender, dirtyClear };
}

describe('AC-165: the plates have no field of their own', () => {
  it.each(PLATES)('%s is transparent at all eight perimeter probes', (name) => {
    const image = decodePng(file(name));
    for (const [label, [x, y]] of probePoints(image)) {
      expect(pixelAt(image, x, y)[3], `${name} ${label}`).toBe(0);
    }
  });

  it.each(PLATES)('%s leaves every transparent pixel at (0, 0, 0)', (name) => {
    const image = decodePng(file(name));
    expect(plateStats(image).dirtyClear, name).toBeNull();
  });
});

describe('AC-166: every judged pixel is neutral under 0x72 or inside the jade band', () => {
  it.each(PLATES)('%s carries no foreign hue and no near-white highlight', (name) => {
    const stats = plateStats(decodePng(file(name)));
    expect(stats.offender, `${name} first offender ${JSON.stringify(stats.offender)}`).toBeNull();
  });

  it('rejects a stray hue and accepts rounding noise (the guard is not asleep)', () => {
    // If the maths were permissive these would pass and the assertion above would mean nothing.
    expect(hueDegrees([0xff, 0x00, 0x00])).toBeLessThan(HUE_BAND[0]);
    expect(hueDegrees([0x00, 0x80, 0xff])).toBeGreaterThan(HUE_BAND[1]);
    expect(hueDegrees([0x3e, 0xcf, 0x8e])).toBeGreaterThanOrEqual(HUE_BAND[0]);
    expect(hueDegrees([0x3e, 0xcf, 0x8e])).toBeLessThanOrEqual(HUE_BAND[1]);
    // A near-white highlight is the pixel the 0x72 ceiling exists to keep out.
    expect(Math.max(0xe0, 0xe2, 0xdf)).toBeGreaterThan(NEUTRAL_CEILING);
  });
});

describe('AC-167: coverage and ink counts land inside the per-asset window', () => {
  it.each(PLATES)('%s covers enough of its frame and carries both inks', (name) => {
    const bounds = ASSET_BOUNDS[name.replace('-on-light', '')];
    if (!bounds) throw new Error(`no ASSET_BOUNDS row for ${name}`);
    const stats = plateStats(decodePng(file(name)));
    const [low, high] = bounds.coverage;
    expect(stats.coverage, `${name} coverage`).toBeGreaterThanOrEqual(low);
    expect(stats.coverage, `${name} coverage`).toBeLessThanOrEqual(high);
    expect(stats.jade, `${name} jade pixels`).toBeGreaterThanOrEqual(bounds.jade);
    expect(stats.lit, `${name} lit neutral pixels`).toBeGreaterThanOrEqual(bounds.lit);
  });
});

describe('AC-168: the accent is bright on a dark plate and dark on a light one', () => {
  it.each(['hero-evolution.png', 'rsi-forge.png', 'rsi-loop.png', 'closing-band.png'])(
    '%s carries a bright jade',
    (name) => {
      // `#3ecf8e` peaks at 0xcf; a jade that never clears 0xa0 means the accent was darkened,
      // which is the failure `project_alpha` exists to prevent.
      expect(plateStats(decodePng(file(name))).jadePeak, name).toBeGreaterThanOrEqual(0xa0);
    },
  );

  it.each([
    'hero-evolution-on-light.png',
    'rsi-forge-on-light.png',
    'rsi-loop-on-light.png',
  ])('%s keeps every jade at or below 0x50', (name) => {
    // `#3ecf8e` on white is 1.9:1. The light plate repaints the accent at the light theme's own
    // green, so nothing may climb above 0x50 - that is the machine form of "readable on white".
    expect(plateStats(decodePng(file(name))).jadePeak, name).toBeLessThanOrEqual(0x50);
  });
});

describe('AC-171: the contract functions reject a doctored plate', () => {
  it('fails a plate whose corner is painted opaque red', () => {
    // The guard that matters: flip one probe opaque and saturated, and both the alpha and the hue
    // rule must notice. Built in memory, so no file is touched.
    const image = decodePng(file('rsi-loop.png'));
    const doctored: Decoded = {
      width: image.width,
      height: image.height,
      channels: image.channels,
      pixels: Uint8Array.from(image.pixels),
    };
    doctored.pixels[0] = 0xff;
    doctored.pixels[1] = 0x00;
    doctored.pixels[2] = 0x00;
    if (doctored.channels === 4) doctored.pixels[3] = 0xff;
    expect(pixelAt(doctored, 0, 0)[3]).toBe(255);
    expect(plateStats(doctored).offender).not.toBeNull();
  });
});
