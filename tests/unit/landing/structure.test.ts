/**
 * The landing page's structural contract: server-only, no `/api/` beyond the one snippet,
 * one `h1`, anchors that exist, links that resolve, and CTAs that are 44 px.
 *
 * Every assertion reads source text. That is the same technique `tests/unit/toolchain.ts`,
 * `tests/ui/pages.test.ts` and `tests/ui/i18n-coverage.test.ts` already use, and it keeps
 * this gate runnable in plain Node with no jsdom, no server and no network.
 */

import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  ANCHORS,
  CTA_HEADER,
  CTA_PRIMARY,
  CTA_SECONDARY,
  FOOTER_LINKS,
  PATHS,
} from '@/components/landing/landing-content';
import { NAV_ITEMS } from '@/components/console/nav';

const root = process.cwd();
const LANDING_DIR = 'src/components/landing';

/** Every `.ts`/`.tsx` file under a directory, as repo-relative paths. */
function sourceFiles(relativeDir: string): string[] {
  const absolute = path.join(root, relativeDir);
  return fs
    .readdirSync(absolute, { withFileTypes: true })
    .filter((entry) => entry.isFile() && /\.tsx?$/.test(entry.name))
    .map((entry) => `${relativeDir}/${entry.name}`);
}

const LANDING_FILES = sourceFiles(LANDING_DIR);
const PAGE = 'src/app/page.tsx';

/** The rendered source of the whole page: the page file plus every landing component. */
function pageSource(): string {
  return [PAGE, ...LANDING_FILES].map((file) => fs.readFileSync(path.join(root, file), 'utf8')).join('\n');
}

function read(file: string): string {
  return fs.readFileSync(path.join(root, file), 'utf8');
}

describe('AC-107: the page is server-rendered, with one client island', () => {
  it('marks neither the page nor a landing component as a client component', () => {
    const clients = [PAGE, ...LANDING_FILES].filter((file) => read(file).includes("'use client'"));
    expect(clients).toEqual([]);
  });

  it('imports exactly one client component, and it is CopyButton', () => {
    // Ask each imported module whether it is a client component, rather than trusting a
    // name list: a new `'use client'` import shows up whichever file it comes from.
    const clientModules = new Set<string>();
    for (const file of LANDING_FILES) {
      const source = read(file);
      for (const match of source.matchAll(/from '@\/(components\/[^']+)'/g)) {
        const imported = `src/${match[1]}`;
        const candidates = [`${imported}.tsx`, `${imported}.ts`];
        const hit = candidates.find((candidate) => fs.existsSync(path.join(root, candidate)));
        if (!hit) continue;
        if (read(hit).includes("'use client'")) clientModules.add(path.basename(hit));
      }
    }
    expect([...clientModules]).toEqual(['CopyButton.tsx']);
  });
});

describe('AC-108: no data access, and exactly one /api/ literal', () => {
  it('never fetches, never imports the data layer, never probes the session', () => {
    const offenders = [PAGE, ...LANDING_FILES].filter((file) => {
      const source = read(file);
      return /\bfetch\(/.test(source)
        || /from\s+['"](@\/lib|\.\.\/.*\/lib)/.test(source)
        || /\bdb\.|node:sqlite|@\/lib\/db/.test(source)
        || /api\/auth\/session/.test(source);
    });
    expect(offenders).toEqual([]);
  });

  it('contains the `/api/v1/messages` snippet and no other /api/ literal', () => {
    // Comments may name the URL (they explain why it is allowed); the *code* may contain
    // exactly one occurrence, and it is the quickstart snippet.
    const code = [PAGE, ...LANDING_FILES]
      .map((file) => read(file))
      .join('\n')
      .split('\n')
      .filter((line) => !line.trimStart().startsWith('*') && !line.trimStart().startsWith('//'))
      .join('\n');
    const matches = [...code.matchAll(/\/api\//g)];
    expect(matches.length).toBe(1);
    expect(code).toContain('your-router.example/api/v1/messages');
  });
});

describe('AC-109: heading order', () => {
  it('has exactly one h1, in the hero', () => {
    const h1 = pageSource().match(/<h1[\s>]/g) ?? [];
    expect(h1.length).toBe(1);
    expect(read(`${LANDING_DIR}/LandingHero.tsx`)).toContain('<h1');
  });

  it('gives every non-hero section its own h2', () => {
    const roles: Record<string, string> = {
      'LandingPlatform.tsx': 'platform',
      'LandingRsi.tsx': 'rsi',
      'LandingProof.tsx': 'proof',
      'LandingQuickStart.tsx': 'quickstart',
      'LandingClosing.tsx': 'closing',
    };
    for (const [file, id] of Object.entries(roles)) {
      const source = read(`${LANDING_DIR}/${file}`);
      expect(source, file).toContain('<h2');
      expect(source, file).toContain(`id="${id}-title"`);
      expect(source, file).toContain(`aria-labelledby="${id}-title"`);
    }
  });

  it('never skips a level: every h3 sits in a section that has an h2', () => {
    for (const file of LANDING_FILES) {
      const source = read(file);
      if (!source.includes('<h3')) continue;
      // The hero has no h3, so an h3 in a file without an h2 would be a jump.
      expect(source, file).toContain('<h2');
    }
  });

  it('puts each definition term before its description in the evidence band', () => {
    // The `<dl>` content model is `dt*` then `dd*` per group, and a screen reader reads in
    // DOM order: a `dd` first would announce "2" before saying what it counts. The value is
    // moved to the top of the card with `flex flex-col-reverse`, not by reordering the DOM.
    const source = read(`${LANDING_DIR}/LandingProof.tsx`);
    const list = source.slice(source.indexOf('<dl'), source.indexOf('</dl>'));
    expect([...list.matchAll(/<(dt|dd)\b/g)].map((match) => match[1])).toEqual(['dt', 'dd']);
    expect(list).toContain('flex flex-col-reverse');
  });

  it('labels the footer navigation differently from the header navigation', () => {
    // Two landmarks with one accessible name read as a single "navigation" region.
    const footer = read(`${LANDING_DIR}/LandingFooter.tsx`);
    expect(footer).toContain("t('landing.footer.navLabel')");
    expect(read(`${LANDING_DIR}/LandingHeader.tsx`)).toContain("t('landing.nav.label')");
    // One language form, two mutually exclusive toggle buttons.
    expect(footer).toContain('action={switchLandingLocale}');
    expect(footer).toContain('aria-pressed={locale === \'zh-CN\'}');
    expect(footer).toContain('aria-pressed={locale === \'en\'}');
  });
});

describe('the brand lockup goes home', () => {
  it('points the header brand at the site root, named by the dictionary', () => {
    const header = read(`${LANDING_DIR}/LandingHeader.tsx`);
    expect(header).toContain('href="/"');
    expect(header).toContain("aria-label={t('shell.brand.home')}");
    // A native `<a>` here would be a full document reload of a route we are already on.
    expect(header).toContain("from 'next/link'");
    expect(header).not.toContain('aria-label="AragonRouter"');
  });

  it('keeps the anchors on screen below md and compensates the taller header', () => {
    // The three anchors used to be `hidden md:flex`, so a phone visitor had no in-page
    // navigation at all. They are now the header's second row, and every sticky section has
    // to leave room for that extra row when a jump link lands on it.
    const header = read(`${LANDING_DIR}/LandingHeader.tsx`);
    expect(header).toContain('order-last flex w-full gap-6 overflow-x-auto');
    expect(header).not.toContain('hidden md:flex');
    for (const file of ['LandingPlatform.tsx', 'LandingRsi.tsx', 'LandingQuickStart.tsx']) {
      expect(read(`${LANDING_DIR}/${file}`), file).toContain('scroll-mt-28');
    }
  });
});

describe('AC-110: the header anchors are the section ids', () => {
  it('renders one section per declared anchor, with that id', () => {
    const source = pageSource();
    for (const anchor of ANCHORS) {
      expect(source, anchor.id).toContain(`id="${anchor.id}"`);
      expect(source, anchor.id).toContain(`href={\`#\${anchor.id}\`}`);
    }
  });

  it('declares the three anchors the header shows', () => {
    expect(ANCHORS.map((anchor) => anchor.id)).toEqual(['platform', 'rsi', 'quickstart']);
  });
});

describe('AC-111: every link resolves to a real route', () => {
  const navHrefs = new Set(NAV_ITEMS.map((item) => item.href));

  it('links only to console routes and /login', () => {
    const internal = new Set<string>([PATHS.console, PATHS.rsi, PATHS.docs, PATHS.install, PATHS.signIn]);
    for (const href of internal) {
      const known = href === PATHS.signIn || navHrefs.has(href);
      expect(known, href).toBe(true);
    }
    const declared = new Set(FOOTER_LINKS.map((link) => link.href));
    for (const href of declared) {
      const known = href === PATHS.signIn || navHrefs.has(href);
      expect(known, href).toBe(true);
    }
  });

  it('has the page file behind every route it links to', () => {
    const pages: Record<string, string> = {
      [PATHS.console]: 'src/app/console/page.tsx',
      [PATHS.rsi]: 'src/app/console/agent/page.tsx',
      [PATHS.docs]: 'src/app/console/docs/page.tsx',
      [PATHS.install]: 'src/app/console/install/page.tsx',
      [PATHS.signIn]: 'src/app/login/page.tsx',
    };
    for (const [route, file] of Object.entries(pages)) {
      expect(fs.existsSync(path.join(root, file)), `${route} -> ${file}`).toBe(true);
    }
  });
});

describe('AC-112: no third-party URL in the shipped source', () => {
  it('only ever mentions the placeholder host', () => {
    const offenders = [PAGE, ...LANDING_FILES].flatMap((file) => {
      const source = read(file);
      return [...source.matchAll(/https?:\/\/[^\s'"`)]+/g)]
        .map((match) => match[0])
        .filter((url) => !url.startsWith('https://your-router.example'));
    });
    expect(offenders).toEqual([]);
  });

  it('never hot-links an Unsplash image', () => {
    for (const file of [PAGE, ...LANDING_FILES]) {
      expect(read(file)).not.toContain('images.unsplash.com');
    }
  });
});

describe('AC-119: icons come from the eighteen names the console already compiles', () => {
  const NAV_ICONS = new Set(
    [...read('src/components/console/nav.ts').matchAll(/^\s{2}([A-Z][A-Za-z0-9]+),$/gm)].map(
      (match) => match[1],
    ),
  );

  it('imports nothing else from lucide-react', () => {
    const offenders: string[] = [];
    for (const file of LANDING_FILES) {
      const source = read(file);
      for (const match of source.matchAll(/import\s*\{([^}]+)\}\s*from\s*'lucide-react'/g)) {
        for (const raw of (match[1] ?? '').split(',')) {
          const name = raw.trim().replace(/^type\s+/, '');
          if (!name || name === 'type LucideIcon') continue;
          if (name === 'LucideIcon') continue;
          if (!NAV_ICONS.has(name)) offenders.push(`${file}: ${name}`);
        }
      }
    }
    expect(offenders).toEqual([]);
  });

  it('gives every rendered icon a size and a stroke width', () => {
    for (const file of LANDING_FILES) {
      const source = read(file);
      for (const match of source.matchAll(/<(?!Icon\b)([A-Z][A-Za-z]+)\s+size=/g)) {
        const name = match[1];
        if (!NAV_ICONS.has(name)) continue;
        const tag = source.slice(match.index, source.indexOf('/>', match.index));
        expect(tag, `${file}: ${name}`).toContain('strokeWidth={1.75}');
        expect(tag, `${file}: ${name}`).toContain('aria-hidden="true"');
      }
    }
  });
});

describe('AC-121: one fade-in, no other animation', () => {
  it('uses animate-fade-in exactly once, in the hero', () => {
    const occurrences = LANDING_FILES.flatMap((file) =>
      [...read(file).matchAll(/animate-fade-in/g)].map(() => file),
    );
    expect(occurrences).toEqual([`${LANDING_DIR}/LandingHero.tsx`]);
  });

  it('adds no other animate-* class anywhere in the landing directory', () => {
    const offenders = LANDING_FILES.filter((file) => {
      const source = read(file);
      const animations = [...source.matchAll(/\banimate-[a-z-]+/g)].map((match) => match[0]);
      return animations.some((name) => name !== 'animate-fade-in');
    });
    expect(offenders).toEqual([]);
  });

  it('adds no keyframes to globals.css', () => {
    // The stylesheet is out of scope for this round: the tailwind config already ships
    // `fade-in`, and the global reduced-motion rule zeroes it.
    expect(read('src/app/globals.css')).not.toContain('@keyframes');
  });
});

describe('AC-123: in-page CTAs are 44 px, the header CTA is 36 px', () => {
  it('puts h-11 and min-h-11 on the two in-page constants only', () => {
    expect(CTA_PRIMARY).toContain('h-11');
    expect(CTA_PRIMARY).toContain('min-h-11');
    expect(CTA_SECONDARY).toContain('h-11');
    expect(CTA_SECONDARY).toContain('min-h-11');
    expect(CTA_HEADER).toContain('h-9');
    expect(CTA_HEADER).not.toContain('h-11');
  });

  it('uses each constant on the links the design names', () => {
    const count = (file: string, constant: string): number =>
      [...read(`${LANDING_DIR}/${file}`).matchAll(
        new RegExp(`className=\\{[^}]*\\b${constant}\\b`, 'g'),
      )].length;
    expect(count('LandingHero.tsx', 'CTA_PRIMARY')).toBe(1);
    expect(count('LandingHero.tsx', 'CTA_SECONDARY')).toBe(1);
    expect(count('LandingRsi.tsx', 'CTA_PRIMARY')).toBe(1);
    expect(count('LandingClosing.tsx', 'CTA_PRIMARY')).toBe(1);
    expect(count('LandingClosing.tsx', 'CTA_SECONDARY')).toBe(1);
    expect(count('LandingHeader.tsx', 'CTA_HEADER')).toBe(1);
  });

  it('keeps the header CTA on one line at 320px', () => {
    // Without these two, "Open RSI Evolution" wraps inside the 36px button and pushes the
    // header taller than the console's own topbar. Found in the browser, see verify/.
    expect(CTA_HEADER).toContain('whitespace-nowrap');
    expect(CTA_HEADER).toContain('shrink-0');
  });

  it('never renders a Button with an href (Button is a <button>, not a link)', () => {
    for (const file of [PAGE, ...LANDING_FILES]) {
      const source = read(file);
      expect(source, file).not.toMatch(/<Button[^>]*href=/);
      expect(source, file).not.toMatch(/<Button[^>]*asChild/);
      expect(source, file).not.toMatch(/<Link>\s*<Button/);
    }
  });
});

describe('AC-122: token colours and opacity are used in the form the browser honours', () => {
  /**
   * Two silent-failure shapes, each of which shipped a broken section before this test; the
   * screenshots are in `docs/plans/rsi-evolution-landing/verify/`.
   *
   *  1. `<color>/<alpha>` on a C10 token. Tailwind 3 emits `rgb(var(--bg) / .7)` for
   *     `bg-bg/70`, which is not a valid colour, so the utility paints nothing at all - the
   *     closing band rendered its photograph completely uncovered.
   *  2. `opacity-<n>` with `n` off Tailwind's default scale (70 / 75 / 80 ...). No rule is
   *     emitted, so the element keeps `opacity: 1` and the intended veil becomes a wall -
   *     the same band rendered flat `#121212` with the photograph invisible.
   */
  const TOKEN_NAMES = [
    'bg',
    'surface',
    'surface-2',
    'text',
    'muted',
    'brand',
    'on-brand',
    'border',
    'border-strong',
    'danger',
    'warning',
    'info',
  ];
  const TOKEN_WITH_ALPHA = new RegExp(
    `\\b(?:bg|text|border|from|to|via|ring|outline|fill|stroke)-(?:${TOKEN_NAMES.join('|')})/\\d+`,
  );
  const DEFAULT_OPACITY = new Set([
    0, 5, 10, 15, 20, 25, 30, 35, 40, 45, 50, 55, 60, 65, 70, 75, 80, 85, 90, 95, 100,
  ]);

  it('never puts an alpha modifier on a token colour', () => {
    const offenders: string[] = [];
    for (const file of LANDING_FILES) {
      let inBlockComment = false;
      for (const line of read(file).split('\n')) {
        // JSX comments open with `{/*`, so the leading braces are stripped before the test.
        const trimmed = line.trimStart().replace(/^\{+/, '');
        // The doc comments name the broken shape on purpose; only code is checked.
        if (inBlockComment) {
          if (trimmed.includes('*/')) inBlockComment = false;
          continue;
        }
        if (trimmed.startsWith('/*')) {
          if (!trimmed.includes('*/')) inBlockComment = true;
          continue;
        }
        if (trimmed.startsWith('*') || trimmed.startsWith('//')) continue;
        for (const match of line.matchAll(new RegExp(TOKEN_WITH_ALPHA, 'g'))) {
          offenders.push(`${file}: ${match[0]}`);
        }
      }
    }
    expect(offenders).toEqual([]);
  });

  it('only uses opacity values Tailwind actually ships', () => {
    const offenders: string[] = [];
    for (const file of LANDING_FILES) {
      for (const line of read(file).split('\n')) {
        if (line.trimStart().startsWith('*') || line.trimStart().startsWith('//')) continue;
        for (const match of line.matchAll(/\bopacity-(\d+)\b/g)) {
          if (!DEFAULT_OPACITY.has(Number(match[1]))) offenders.push(`${file}: ${match[0]}`);
        }
      }
    }
    expect(offenders).toEqual([]);
  });

  it('keeps the closing band readable: a veil, an edge fade and a text-colour lead', () => {
    const source = read(`${LANDING_DIR}/LandingClosing.tsx`);
    expect(source).toContain('bg-bg opacity-70');
    expect(source).toContain('linear-gradient(180deg,var(--bg)');
    // `text-muted` on a lit photograph is ~2.4:1, so this one paragraph uses `text-text`.
    expect(source).toContain('leading-[26px] text-text');
  });

  it('paints the sticky header from a layer instead of a token alpha', () => {
    const source = read(`${LANDING_DIR}/LandingHeader.tsx`);
    expect(source).toContain('bg-bg opacity-80');
    expect(source).toContain('backdrop-blur');
  });
});

describe('AC-125: nothing forces a width wider than 320 px', () => {
  it('uses no arbitrary pixel width above 320', () => {
    // `max-w-[960px]` is a ceiling on the screenshot, not a fixed width: it shrinks. Only a
    // bare/min width can overflow a 320px viewport, so those are what this counts.
    const offenders = [PAGE, ...LANDING_FILES].flatMap((file) =>
      [...read(file).matchAll(/(?:^|[\s"'`])(?:min-)?w-\[(\d+)px\]/g)]
        .filter((match) => Number(match[1]) > 320)
        .map((match) => `${file}: ${match[0].trim()}`),
    );
    expect(offenders).toEqual([]);
  });

  it('keeps the console container width and the standard gutters', () => {
    expect(read('tailwind.config.ts')).toContain("console: '1200px'");
    expect(read(`${LANDING_DIR}/LandingHero.tsx`)).toContain('max-w-console');
  });
});
