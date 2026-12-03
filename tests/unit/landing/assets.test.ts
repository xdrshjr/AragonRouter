import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const root = process.cwd();
const LANDING_DIR = path.join(root, 'public/landing');

interface PngHeader {
  width: number;
  height: number;
  /** PNG colour type from the IHDR chunk. */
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
  'rsi-loop.png': 245 * 1024,
  'rsi-loop-on-light.png': 245 * 1024,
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

  it.each(PLATES)('%s carries an indexed palette with transparency', (name) => {
    const buffer = file(name);
    expect(readPngHeader(buffer)).toMatchObject({ colourType: 3, interlaced: false });
    let offset = 8;
    while (offset < buffer.length) {
      const length = buffer.readUInt32BE(offset);
      if (buffer.toString('ascii', offset + 4, offset + 8) === 'tRNS') {
        const alpha = buffer.subarray(offset + 8, offset + 8 + length);
        expect(alpha.includes(0)).toBe(true);
        return;
      }
      offset += length + 12;
    }
    throw new Error('Missing palette transparency in ' + name);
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

  it.each(Object.keys(SIZES))('%s matches the approved switchboard export', (name) => {
    const source = path.join(root, 'docs/imgs/landing-page-candidates/site-assets/landing', name);
    expect(file(name).equals(fs.readFileSync(source))).toBe(true);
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
});
