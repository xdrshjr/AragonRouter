/**
 * AC-120 / AC-122 / AC-139: the shipped images exist, are the sizes the layout assumes, fit
 * their byte budgets, and satisfy the colour contract the build script asserts.
 *
 * The PNG and JPEG headers are read here rather than through Pillow: this suite runs in
 * Node, so the dimensions come from the IHDR / SOF markers. The colour rules are re-checked
 * independently of `design/build-landing-assets.py` - a regression has to defeat both:
 *
 *  - the flat loop plates: every pixel on the plate's `background -> brand` ramp or a bounded
 *    neutral, and the eight perimeter points exactly on the plate background;
 *  - the two rendered plates: every pixel grey (channel spread <= 6) or inside the jade hue
 *    band, and the same eight points exactly on the dark background.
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
    .filter((file) => /\.tsx?$/.test(file))
    .map((item) => fs.readFileSync(item, 'utf8'))
    .join('\n');
}

const BUDGET = {
  'hero-evolution.png': 300 * 1024,
  'rsi-forge.png': 300 * 1024,
  'rsi-loop.png': 160 * 1024,
  'rsi-loop-on-light.png': 160 * 1024,
  'closing-band.jpg': 240 * 1024,
  'open-graph.jpg': 180 * 1024,
} as const;

describe('AC-120: the shipped bitmaps', () => {
  it('ships exactly the files the page references, and no orphan', () => {
    for (const name of Object.keys(BUDGET)) {
      expect(fs.existsSync(path.join(LANDING_DIR, name)), name).toBe(true);
    }
    expect(fs.existsSync(path.join(LANDING_DIR, 'CREDITS.md'))).toBe(true);
    // The loop's light plate is derived by `lightPlateSrc`, so it is the one file no source
    // line names; everything else has to be referenced by name, and nothing unreferenced ships.
    const referenced = new Set(
      [...landingSource().matchAll(/\/landing\/([A-Za-z0-9@.-]+\.(?:png|jpg))/g)]
        .map((match) => match[1]),
    );
    expect(referenced.has('hero-evolution.png')).toBe(true);
    expect(referenced.has('rsi-forge.png')).toBe(true);
    expect(referenced.has('rsi-loop.png')).toBe(true);
    expect(referenced.has('closing-band.jpg') || referenced.has('open-graph.jpg')).toBe(true);
    for (const name of referenced) expect(Object.keys(BUDGET), name).toContain(name);
    const onDisk = fs.readdirSync(LANDING_DIR).filter((name) => /\.(?:png|jpg)$/.test(name));
    expect(onDisk.sort()).toEqual(Object.keys(BUDGET).sort());
  });

  it.each([
    ['hero-evolution.png', 1536, 960],
    ['rsi-forge.png', 1600, 800],
    ['rsi-loop.png', 1200, 800],
    ['rsi-loop-on-light.png', 1200, 800],
  ])('%s is %ix%i and within its budget', (name, width, height) => {
    const buffer = file(name);
    const header = readPngHeader(buffer);
    expect({ width: header.width, height: header.height }).toEqual({ width, height });
    expect([2, 6]).toContain(header.colourType);
    expect(header.interlaced).toBe(false);
    expect(buffer.length).toBeLessThanOrEqual(BUDGET[name as keyof typeof BUDGET]);
  });

  it('closing-band.jpg is 2400x900 and within its budget', () => {
    const buffer = file('closing-band.jpg');
    expect(readJpegSize(buffer)).toEqual({ width: 2400, height: 900 });
    expect(buffer.length).toBeLessThanOrEqual(BUDGET['closing-band.jpg']);
  });

  it('open-graph.jpg is 1200x630 and within its budget', () => {
    // The share card replaced a 512px square logo, which every link preview cropped to
    // 1.91:1 and lost half of. `design/build-landing-assets.py::build_og_card` composes it
    // from the hero master, so it has to keep the size the metadata block declares.
    const buffer = file('open-graph.jpg');
    expect(readJpegSize(buffer)).toEqual({ width: 1200, height: 630 });
    expect(buffer.length).toBeLessThanOrEqual(BUDGET['open-graph.jpg']);
  });

  it('keeps the total published image weight under 1 MB, two 3D renders included', () => {
    const total = Object.keys(BUDGET).reduce(
      (sum, name) => sum + fs.statSync(path.join(LANDING_DIR, name)).size,
      0,
    );
    expect(total).toBeLessThan(1024 * 1024);
  });

  it('never publishes a rendered plate larger than the native render it came from', () => {
    // The masters are committed at the generator's native size. Upscaling one to fake
    // resolution would spend the byte budget on interpolation noise.
    for (const [published, master] of [
      ['hero-evolution.png', 'landing-warrior-hero-v1.png'],
      ['rsi-forge.png', 'landing-warrior-forge-v1.png'],
    ] as const) {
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

describe('AC-122: the closing band keeps its text readable', () => {
  it('paints a --bg veil and an edge fade over the photograph', () => {
    const source = fs.readFileSync(
      path.join(root, 'src/components/landing/LandingClosing.tsx'),
      'utf8',
    );
    // `bg-bg opacity-70`, never `bg-bg/70` - see the AC-122 case in structure.test.ts for why.
    expect(source).toContain('bg-bg opacity-70');
    expect(source).toContain('linear-gradient(180deg,var(--bg)');
    expect(source).toContain('object-cover');
  });

  it('keeps the dark plates off a light page by framing every image', () => {
    for (const name of [
      'LandingHero.tsx',
      'LandingHexagon.tsx',
      'LandingRsi.tsx',
      'LandingProof.tsx',
    ]) {
      const source = fs.readFileSync(path.join(root, 'src/components/landing', name), 'utf8');
      expect(source, name).toContain('border-border');
      expect(source, name).toContain('rounded-card');
    }
  });
});

/** Decode a PNG into RGB triples using Node's own `zlib`. */
function decodePng(buffer: Buffer): { width: number; height: number; pixels: Uint8Array } {
  const header = readPngHeader(buffer);
  if (header.colourType !== 2) throw new Error('decoder expects truecolour (colour type 2)');
  const chunks: Buffer[] = [];
  let offset = 8;
  while (offset < buffer.length) {
    const length = buffer.readUInt32BE(offset);
    const type = buffer.subarray(offset + 4, offset + 8).toString('ascii');
    if (type === 'IDAT') chunks.push(buffer.subarray(offset + 8, offset + 8 + length));
    offset += 12 + length;
  }
  const raw = inflateSync(Buffer.concat(chunks));
  const stride = header.width * 3;
  const pixels = new Uint8Array(header.width * header.height * 3);
  let previous = new Uint8Array(stride);
  for (let row = 0; row < header.height; row += 1) {
    const start = row * (stride + 1);
    const filter = raw.readUInt8(start);
    const line = Uint8Array.from(raw.subarray(start + 1, start + 1 + stride));
    for (let index = 0; index < stride; index += 1) {
      const current = line[index] ?? 0;
      const left = index >= 3 ? (line[index - 3] ?? 0) : 0;
      const up = previous[index] ?? 0;
      const upLeft = index >= 3 ? (previous[index - 3] ?? 0) : 0;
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
  return { width: header.width, height: header.height, pixels };
}

/**
 * These files are 8-bit truecolour and non-interlaced (asserted above), which is the only
 * case this decoder claims to handle - so the "no text, no foreign hue" rule can be
 * checked inside the gate instead of only by the Python script.
 */
type Pixel = [number, number, number];

function pixelAt(image: { width: number; pixels: Uint8Array }, x: number, y: number): Pixel {
  const index = (y * image.width + x) * 3;
  return [image.pixels[index] ?? 0, image.pixels[index + 1] ?? 0, image.pixels[index + 2] ?? 0];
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

function eachPixel(
  image: { width: number; height: number; pixels: Uint8Array },
  visit: (pixel: Pixel) => boolean,
): Pixel | null {
  for (let index = 0; index < image.pixels.length; index += 3) {
    const pixel: Pixel = [
      image.pixels[index] ?? 0,
      image.pixels[index + 1] ?? 0,
      image.pixels[index + 2] ?? 0,
    ];
    if (visit(pixel)) return pixel;
  }
  return null;
}

describe('the flat palette contract, checked independently of the build script', () => {
  const TOLERANCE = 12;
  const NEUTRAL_SPREAD = 12;
  /** Per-plate background, brand end and the neutral band that plate may use. */
  const PLATES = {
    dark: {
      background: [0x12, 0x12, 0x12] as const,
      brand: [0x3e, 0xcf, 0x8e] as const,
      // `#121212` .. `#727272`: the loop's `#3a3a3a` outlines plus antialiasing.
      neutral: (r: number, g: number, b: number) =>
        Math.max(r, g, b) - Math.min(r, g, b) <= NEUTRAL_SPREAD && Math.max(r, g, b) <= 0x72,
    },
    light: {
      background: [0xff, 0xff, 0xff] as const,
      brand: [0x0a, 0x74, 0x48] as const,
      // `#686868` .. `#ffffff`, floored at the luminance of the light brand green.
      neutral: (r: number, g: number, b: number) =>
        Math.max(r, g, b) - Math.min(r, g, b) <= NEUTRAL_SPREAD && Math.min(r, g, b) >= 0x68,
    },
  } as const;

  function distanceToRamp(r: number, g: number, b: number, plate: keyof typeof PLATES): number {
    const [bgR, bgG, bgB] = PLATES[plate].background;
    const [brandR, brandG, brandB] = PLATES[plate].brand;
    const vx = brandR - bgR;
    const vy = brandG - bgG;
    const vz = brandB - bgB;
    const wx = r - bgR;
    const wy = g - bgG;
    const wz = b - bgB;
    const denominator = vx * vx + vy * vy + vz * vz;
    const t = Math.max(0, Math.min(1, (wx * vx + wy * vy + wz * vz) / denominator));
    const cx = bgR + t * vx;
    const cy = bgG + t * vy;
    const cz = bgB + t * vz;
    return Math.sqrt((r - cx) ** 2 + (g - cy) ** 2 + (b - cz) ** 2);
  }

  it.each([
    ['rsi-loop.png', 'dark'],
    ['rsi-loop-on-light.png', 'light'],
  ] as const)('%s is on its plate palette and meets the page background', (name, plate) => {
    const definition = PLATES[plate];
    const image = decodePng(file(name));
    for (const [label, [x, y]] of probePoints(image)) {
      expect(pixelAt(image, x, y), `${name} ${label}`).toEqual([...definition.background]);
    }
    const worst = eachPixel(image, ([r, g, b]) =>
      !definition.neutral(r, g, b) && distanceToRamp(r, g, b, plate) > TOLERANCE);
    expect(worst, `${name} first off-ramp pixel ${JSON.stringify(worst)}`).toBeNull();
  });

  it('rejects a stray hue on both plates (the guard is not asleep)', () => {
    // If the maths above were permissive, a saturated red would pass and this would fail.
    expect(distanceToRamp(0xff, 0x00, 0x00, 'dark')).toBeGreaterThan(TOLERANCE);
    expect(distanceToRamp(0xff, 0x00, 0x00, 'light')).toBeGreaterThan(TOLERANCE);
    expect(PLATES.dark.neutral(0x12, 0x12, 0x12)).toBe(true);
    expect(PLATES.light.neutral(0xff, 0xff, 0xff)).toBe(true);
    // Near-black ink would be a glyph on the light plate, so it must not count as neutral.
    expect(PLATES.light.neutral(0x0a, 0x0a, 0x0a)).toBe(false);
  });
});

describe('AC-139: the rendered hue-band contract, checked independently of the script', () => {
  const NEUTRAL_CHROMA = 6;
  const HUE_BAND: [number, number] = [140, 165];
  const DARK_BACKGROUND: Pixel = [0x12, 0x12, 0x12];

  /** Hue in degrees, the way a colour picker shows it (0 = red, 120 = green, 240 = blue). */
  function hueDegrees([r, g, b]: Pixel): number {
    const max = Math.max(r, g, b);
    const chroma = max - Math.min(r, g, b);
    if (chroma === 0) return 0;
    const sector =
      max === r ? (g - b) / chroma : max === g ? (b - r) / chroma + 2 : (r - g) / chroma + 4;
    return (((sector * 60) % 360) + 360) % 360;
  }

  /** A pixel the page may not show: visibly coloured, and not jade. Mirrors the Python rule. */
  function isOffBand(pixel: Pixel): boolean {
    const chroma = Math.max(...pixel) - Math.min(...pixel);
    if (chroma <= NEUTRAL_CHROMA) return false;
    const hue = hueDegrees(pixel);
    return hue < HUE_BAND[0] || hue > HUE_BAND[1];
  }

  it.each(['hero-evolution.png', 'rsi-forge.png'])(
    '%s is grey or jade, and meets the page background',
    (name) => {
      const image = decodePng(file(name));
      for (const [label, [x, y]] of probePoints(image)) {
        expect(pixelAt(image, x, y), `${name} ${label}`).toEqual(DARK_BACKGROUND);
      }
      const worst = eachPixel(image, isOffBand);
      expect(worst, `${name} first pixel outside grey/jade ${JSON.stringify(worst)}`).toBeNull();
    },
  );

  it('carries jade and graphite, not a flat field (the files are real pictures)', () => {
    for (const name of ['hero-evolution.png', 'rsi-forge.png']) {
      const image = decodePng(file(name));
      let jade = 0;
      let lit = 0;
      eachPixel(image, ([r, g, b]) => {
        if (Math.max(r, g, b) - Math.min(r, g, b) > 24) jade += 1;
        if (r === g && g === b && r > 0x60) lit += 1;
        return false;
      });
      expect(jade, `${name} jade pixels`).toBeGreaterThan(5000);
      expect(lit, `${name} lit graphite pixels`).toBeGreaterThan(1000);
    }
  });

  it('rejects a stray hue and accepts rounding noise (the guard is not asleep)', () => {
    expect(isOffBand([0xff, 0x00, 0x00])).toBe(true);
    expect(isOffBand([0x00, 0x80, 0xff])).toBe(true);
    expect(isOffBand([0x00, 0x80, 0x80])).toBe(true);
    expect(isOffBand([0x3e, 0xcf, 0x8e])).toBe(false);
    expect(isOffBand([0x06, 0x07, 0x06])).toBe(false);
    expect(isOffBand([0xe0, 0xe2, 0xdf])).toBe(false);
  });
});
