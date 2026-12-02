/**
 * The copy contract: the `landing` namespace, the four evidence numbers, the metadata and
 * the "no Han characters outside the dictionary" rule.
 */

import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { en } from '@/i18n/messages/en';
import { zhCN } from '@/i18n/messages/zh-CN';
import { landing as landingEn } from '@/i18n/messages/en/landing';
import { COMPANY, FACTS } from '@/components/landing/landing-content';

const root = process.cwd();
const LANDING_DIR = 'src/components/landing';
const PAGE = 'src/app/page.tsx';

function read(file: string): string {
  return fs.readFileSync(path.join(root, file), 'utf8');
}

function landingFiles(): string[] {
  const absolute = path.join(root, LANDING_DIR);
  return fs
    .readdirSync(absolute, { withFileTypes: true })
    .filter((entry) => entry.isFile() && /\.tsx?$/.test(entry.name))
    .map((entry) => `${LANDING_DIR}/${entry.name}`);
}

const KEYS = Object.keys(landingEn);
const PAGE_SOURCE = [PAGE, ...landingFiles()].map(read).join('\n');

describe('AC-179: the landing namespace budget and its shape', () => {
  it('ships 128 keys, under the 140-key budget', () => {
    // 129 at the warrior triptych round, minus the two badge keys, the "the numbers here show
    // the layout" sentence and the footer's stack line (4), plus the two provenance labels and
    // the headquarters sentence (3).
    expect(KEYS.length).toBe(128);
    expect(KEYS.length).toBeLessThanOrEqual(140);
  });

  it('defines the same keys in both languages', () => {
    const enKeys = KEYS.filter((key) => key in en).sort();
    const zhKeys = KEYS.filter((key) => key in zhCN).sort();
    expect(zhKeys).toEqual(enKeys);
    expect(enKeys.length).toBe(KEYS.length);
  });

  it('keeps every key inside the `landing.` namespace', () => {
    for (const key of KEYS) {
      expect(key, key).toMatch(/^landing\.[a-z][A-Za-z0-9.]*$/);
    }
  });
});

describe('AC-181: no dead copy', () => {
  it('references every landing key from the page or its components', () => {
    const unreferenced = KEYS.filter((key) => !PAGE_SOURCE.includes(`'${key}'`));
    expect(unreferenced).toEqual([]);
  });
});

describe('AC-180: the new values are translated, and the retired ones are gone', () => {
  const CJK = /[\u4e00-\u9fff]/;

  it('translates the three added keys, with Han characters in Chinese', () => {
    for (const key of [
      'landing.benchmarks.source.measured',
      'landing.benchmarks.source.reference',
      'landing.footer.hq',
    ] as const) {
      const zh = zhCN[key as keyof typeof zhCN];
      expect(zh, key).toBeTruthy();
      expect(CJK.test(zh), key).toBe(true);
      expect(zh, key).not.toBe(landingEn[key as keyof typeof landingEn]);
    }
  });

  it('keeps the retired keys out of both dictionaries', () => {
    for (const key of [
      'landing.benchmarks.badge.measured',
      'landing.benchmarks.badge.illustrative',
      'landing.benchmarks.method.illustrative',
      'landing.footer.builtWith',
    ]) {
      expect(KEYS, key).not.toContain(key);
      expect(Object.keys(zhCN), key).not.toContain(key);
    }
  });

  it('no longer renders the stack line the footer used to carry', () => {
    // The user asked for this line to go. Asserted on the footer source rather than on the
    // dictionary alone: a key deleted here but still typed into a component would ship the
    // sentence anyway. Scoped to that one file on purpose - other landing modules mention
    // "TypeScript" in a comment about the stylesheet, which is not this claim.
    const footer = read(`${LANDING_DIR}/LandingFooter.tsx`);
    for (const needle of ['Next.js', 'node:sqlite', 'landing.footer.builtWith', 'builtWith']) {
      expect(footer, needle).not.toContain(needle);
    }
    // The rendered footer text names the company instead, so the strip still says something.
    expect(footer).toContain('COMPANY.name');
  });
});

describe('AC-183: the company signature', () => {
  it('names the company and its headquarters, outside the dictionary', () => {
    // A proper noun cannot be a dictionary value: both languages spell it the same, and
    // `i18n-dictionary.test.ts` rejects a value that does not differ.
    expect(COMPANY.name).toBe('Aragon AI Team');
    expect(COMPANY.region).toContain('New York');
    expect(KEYS).not.toContain('landing.footer.company');
    const footer = read(`${LANDING_DIR}/LandingFooter.tsx`);
    expect(footer).toContain('COMPANY.name');
    expect(footer).toContain("t('landing.footer.hq')");
  });
});

describe('AC-115: zero Han characters outside the dictionary', () => {
  const CJK = /[\u4e00-\u9fff]/;

  it('keeps the page and every landing component free of CJK', () => {
    const offenders = [PAGE, ...landingFiles()].filter((file) => CJK.test(read(file)));
    expect(offenders).toEqual([]);
  });

  it('keeps the copy scanners pointed at the page', () => {
    // `tests/ui/i18n-coverage.test.ts` and `tests/ui/pages.test.ts` decide what "the app"
    // is; a page missing from those lists is a page whose copy is never checked.
    expect(read('tests/ui/i18n-coverage.test.ts')).toContain("'app/page.tsx'");
    expect(read('tests/ui/pages.test.ts')).toContain("'app/page.tsx'");
  });
});

describe('AC-118: the four evidence numbers match the code', () => {
  const value = (id: string): number => {
    const fact = FACTS.find((entry) => entry.id === id);
    if (!fact) throw new Error(`missing fact ${id}`);
    return fact.value;
  };

  it('counts two protocol entry points', () => {
    const entryPoints = ['src/app/api/v1/messages/route.ts', 'src/app/api/v1/chat/completions/route.ts'];
    expect(entryPoints.filter((file) => fs.existsSync(path.join(root, file))).length).toBe(
      value('protocols'),
    );
  });

  it('counts six media capabilities', () => {
    const ids = read('src/lib/media/types.ts').match(/CAPABILITY_IDS = \[([\s\S]*?)\] as const/);
    const entries = [...(ids?.[1] ?? '').matchAll(/'[a-z_]+'/g)];
    expect(entries.length).toBe(value('media'));
  });

  it('counts three account tiers', () => {
    const tier = read('src/lib/types.ts').match(/UserTier = ([^;]+);/);
    const members = [...(tier?.[1] ?? '').matchAll(/'[a-z]+'/g)];
    expect(members.length).toBe(value('tiers'));
  });

  it('claims one process, and nothing in package.json contradicts it', () => {
    const manifest = JSON.parse(read('package.json')) as {
      dependencies?: Record<string, string>;
      devDependencies?: Record<string, string>;
    };
    const all = { ...manifest.dependencies, ...manifest.devDependencies };
    const clustered = /pm2|bullmq|bull|agenda|ioredis|redis|cluster/i;
    expect(Object.keys(all).filter((name) => clustered.test(name))).toEqual([]);
    expect(all.next).toBeDefined();
    expect(all['node:sqlite']).toBeUndefined(); // built in, not a dependency
    expect(value('process')).toBe(1);
  });

  it('renders the numbers straight from the constant', () => {
    expect(read(`${LANDING_DIR}/LandingProof.tsx`)).toContain('{fact.value}');
    expect(read(`${LANDING_DIR}/LandingProof.tsx`)).toContain('FACTS.map');
  });
});

describe('AC-128: metadata, including the Open Graph image', () => {
  const source = read(PAGE);

  it('sets a title, a description and a canonical URL', () => {
    expect(source).toContain("t('landing.meta.title')");
    expect(source).toContain("t('landing.meta.description')");
    expect(source).toContain("canonical: '/'");
  });

  it('rewrites the whole openGraph block, images included', () => {
    // Next replaces metadata field by field, so a page that sets `openGraph` loses the root
    // layout's `images` entirely. Repeating the card here is the only way to keep one.
    expect(source).toMatch(/openGraph:\s*\{/);
    expect(source).toContain(
      "images: [{ url: '/landing/open-graph.jpg', width: 1200, height: 630, alt: 'AragonRouter' }]",
    );
    expect(source).toContain("siteName: 'AragonRouter'");
  });

  it('ships a 1.91:1 card to Twitter and the chat clients that prefer it', () => {
    // Without a `twitter` block those clients fall back to Open Graph, which is the path
    // that used to serve a square logo cropped to 1.91:1.
    expect(source).toContain("card: 'summary_large_image'");
    expect(source).toContain("images: ['/landing/open-graph.jpg']");
  });

  it('opts this one page back into indexing without touching the root layout', () => {
    expect(source).toContain('robots: { index: true, follow: true }');
    expect(read('src/app/layout.tsx')).toContain('robots: { index: false, follow: false }');
  });
});
