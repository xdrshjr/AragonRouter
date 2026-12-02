/**
 * The landing page's structural contract: server-only apart from three named islands, no
 * `/api/` beyond the one snippet, one `h1`, anchors that exist, links that resolve, CTAs that
 * are 44 px, and motion that cannot hide content.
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
  HEXAGON_AXES,
  HEXAGON_SCALE_MAX,
  PATHS,
  WARRIOR_STAGES,
} from '@/components/landing/landing-content';
import { NAV_ITEMS } from '@/components/console/nav';

const root = process.cwd();
const LANDING_DIR = 'src/components/landing';

/** The three client islands of the 2026-11 redesign, and nothing else may be one. */
const CLIENT_ISLANDS = [
  'LandingBenchmarkChart.tsx',
  'LandingHexagonChart.tsx',
  'LandingReveal.tsx',
];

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
  return [PAGE, ...LANDING_FILES]
    .map((file) => fs.readFileSync(path.join(root, file), 'utf8'))
    .join('\n');
}

function read(file: string): string {
  return fs.readFileSync(path.join(root, file), 'utf8');
}

/** The source with its comments removed: block, line and JSX comments alike. */
function withoutComments(source: string): string {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .split('\n')
    .filter((line) => !line.trimStart().startsWith('//'))
    .join('\n');
}

describe('AC-140 (was AC-107): the page is server-rendered, apart from three named islands', () => {
  it('marks exactly the three motion islands as client components, never the page', () => {
    const clients = [PAGE, ...LANDING_FILES]
      .filter((file) => read(file).includes("'use client'"))
      .map((file) => path.basename(file))
      .sort();
    expect(clients).toEqual(CLIENT_ISLANDS);
  });

  it('imports exactly four client modules: CopyButton and the three islands', () => {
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
    expect([...clientModules].sort()).toEqual(['CopyButton.tsx', ...CLIENT_ISLANDS].sort());
  });

  it('keeps the shared motion hook out of the server tree', () => {
    // It carries React state; only the islands may import it, so it never reaches a server
    // component and never ships to the client twice.
    const importers = LANDING_FILES.filter((file) =>
      read(file).includes("'@/components/landing/use-landing-motion'"),
    );
    expect(importers.map((file) => path.basename(file)).sort()).toEqual(CLIENT_ISLANDS);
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
      'LandingBenchmarks.tsx': 'benchmarks',
      'LandingHexagon.tsx': 'hexagon',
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

  it('keeps the anchors on screen at every width and compensates the taller header', () => {
    // The anchors are the header's second row below `xl` (five of them no longer fit on one
    // line beside the brand, the two public links and the call to action), so every anchored
    // section has to leave room for that row when a jump link lands on it.
    const header = read(`${LANDING_DIR}/LandingHeader.tsx`);
    expect(header).toContain('order-last flex w-full gap-6 overflow-x-auto');
    expect(header).not.toContain('hidden md:flex');
    expect(header).not.toContain('hidden xl:flex');
    for (const file of [
      'LandingBenchmarks.tsx',
      'LandingHexagon.tsx',
      'LandingPlatform.tsx',
      'LandingRsi.tsx',
      'LandingQuickStart.tsx',
    ]) {
      expect(read(`${LANDING_DIR}/${file}`), file).toContain('scroll-mt-28');
    }
  });
});

describe('AC-110 / AC-143: the header anchors are the section ids, in page order', () => {
  it('renders one section per declared anchor, with that id', () => {
    const source = pageSource();
    for (const anchor of ANCHORS) {
      expect(source, anchor.id).toContain(`id="${anchor.id}"`);
      expect(source, anchor.id).toContain('href={`#${anchor.id}`}');
    }
  });

  it('declares the five anchors the header shows, in the order the page tells its story', () => {
    expect(ANCHORS.map((anchor) => anchor.id)).toEqual([
      'benchmarks',
      'hexagon',
      'rsi',
      'platform',
      'quickstart',
    ]);
  });
});

describe('AC-111: every link resolves to a real route', () => {
  const navHrefs = new Set(NAV_ITEMS.map((item) => item.href));

  it('links only to console routes and /login', () => {
    const internal = new Set<string>([
      PATHS.console,
      PATHS.rsi,
      PATHS.docs,
      PATHS.install,
      PATHS.signIn,
    ]);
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

describe('AC-119: icons come from the names the console already compiles', () => {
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
          if (!name || name === 'LucideIcon') continue;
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
        if (!name || !NAV_ICONS.has(name)) continue;
        const tag = source.slice(match.index, source.indexOf('/>', match.index));
        expect(tag, `${file}: ${name}`).toContain('strokeWidth={1.75}');
        expect(tag, `${file}: ${name}`).toContain('aria-hidden="true"');
      }
    }
  });
});

describe("AC-153: motion is a whitelist, and every class has exactly one owner", () => {
  const ALLOWED = [
    'animate-aura-breathe',
    'animate-aura-drift',
    'animate-breathe',
    'animate-fade-in',
    'animate-ignite',
    'animate-plate-glint',
    'animate-rise-in',
    'animate-seam-sweep',
  ];

  /**
   * Which file may use each class. `animate-ignite` moved the whitelist beyond the hero on
   * purpose: the triptych captions light up in sequence, and that is part of the figure's
   * argument rather than decoration. Everything else stays in the hero.
   */
  const OWNER: Record<string, string> = {
    'animate-aura-breathe': 'LandingHero.tsx',
    'animate-aura-drift': 'LandingHero.tsx',
    'animate-breathe': 'LandingHero.tsx',
    'animate-fade-in': 'LandingHero.tsx',
    'animate-ignite': 'LandingHexagon.tsx',
    'animate-plate-glint': 'LandingHero.tsx',
    'animate-rise-in': 'LandingHero.tsx',
    'animate-seam-sweep': 'LandingHero.tsx',
  };

  it('uses only the eight permitted animate-* classes', () => {
    const used = new Set(
      LANDING_FILES.flatMap((file) =>
        [...read(file).matchAll(/\banimate-[a-z-]+/g)].map((match) => match[0]),
      ),
    );
    expect([...used].sort()).toEqual(ALLOWED);
  });

  it('puts every animate-* class in the one file that owns it', () => {
    // Derived from OWNER rather than written as one regex over the old three names: a regex
    // stops covering the classes added after it was written, and then a new animation can be
    // pasted onto any component without this suite noticing.
    expect(Object.keys(OWNER).sort()).toEqual(ALLOWED);
    for (const className of ALLOWED) {
      const owners = LANDING_FILES.filter((file) =>
        new RegExp(`\\b${className}\\b`).test(read(file)),
      );
      expect(owners, className).toEqual([`${LANDING_DIR}/${OWNER[className]}`]);
    }
  });

  it('fades the largest element without moving it', () => {
    // A displacement on the `h1` or the stage delays the largest contentful paint and shifts
    // layout; only the smaller copy is allowed to rise.
    const hero = read(`${LANDING_DIR}/LandingHero.tsx`);
    const h1 = hero.slice(hero.indexOf('<h1'), hero.indexOf('</h1>'));
    expect(h1).toContain('animate-fade-in');
    expect(h1).not.toContain('animate-rise-in');
  });

  it('declares every keyframe it uses in the Tailwind config, none in globals.css', () => {
    // Tailwind 3 only emits a keyframe when some page uses its `animate-*` class, so the
    // console's stylesheet does not grow by a byte.
    const css = read('src/app/globals.css');
    expect(css).not.toContain('@keyframes');
    const config = read('tailwind.config.ts');
    expect(config).toContain("'rise-in': {");
    expect(config).toContain('breathe: {');
    expect(config).toContain("'seam-sweep': {");
    expect(config).toContain('ignite: {');
    expect(config).toContain("'plate-glint': {");
    expect(config).toContain("'aura-breathe': {");
    expect(config).toContain("'aura-drift': {");
    expect(config).toContain("'rise-in': 'rise-in 520ms");
    expect(config).toContain("breathe: 'breathe 6000ms");
    expect(config).toContain("'seam-sweep': 'seam-sweep 1800ms");
    expect(config).toContain("ignite: 'ignite 620ms");
    expect(config).toContain("'plate-glint': 'plate-glint 5200ms");
  });

  it('pins the ambient layers: coprime periods, and `both` on each shorthand', () => {
    // 10s and 18s share no factor but 2, so the pair's combined envelope only repeats every 90s
    // - that is what makes it read as breathing instead of pulsing, and it is a property of the
    // numbers rather than of the comment above them.
    const config = read('tailwind.config.ts');
    expect(config).toContain("'aura-breathe': 'aura-breathe 10000ms ease-in-out infinite both'");
    expect(config).toContain("'aura-drift': 'aura-drift 18000ms ease-in-out infinite both'");
    const gcd = (a: number, b: number): number => (b === 0 ? a : gcd(b, a % b));
    const lcm = (10000 * 18000) / gcd(10000, 18000);
    expect(lcm).toBe(90_000);
  });

  it('keeps the aura paint rules free of mix-blend-mode and gives each a fallback opacity', () => {
    // `screen` is `1-(1-a)(1-b)`, which on the light theme's pure-white `--bg` is white for every
    // foreground: the ambient light would be invisible in exactly one theme, and no assertion
    // above would notice. The fallback `opacity` is the terminal frame for a browser that
    // disables the animation outright.
    const css = read('src/app/globals.css');
    for (const [className, opacity] of [
      ['hero-aura', '0.35'],
      ['hero-aura-drift', '0.3'],
    ] as const) {
      const rule = css.slice(css.indexOf(`.${className} {`));
      const body = rule.slice(0, rule.indexOf('}'));
      expect(body, className).toContain('background:');
      expect(body, className).toContain('var(--brand-soft)');
      expect(body, className).toContain(`opacity: ${opacity};`);
      expect(body, className).not.toContain('mix-blend-mode');
    }
  });
});

describe('AC-161: the decorative overlays never touch a layout box', () => {
  /**
   * The hero carries two full-bleed overlays: the armour charge (`seam-sweep`) and the specular
   * pass (`plate-glint`). Both are allowed to carry a `transform`, which is otherwise reserved
   * for elements that cannot cause reflow - the rule only holds while they stay out of layout,
   * so `absolute inset-0` plus `pointer-events-none` is what makes the animation legal.
   */
  const LAYOUT_UTILITY = new RegExp(
    String.raw`\b(?:w|h|min-w|min-h|max-w|max-h)-`   // any width or height utility
      + String.raw`|\b[pm][trblxy]?-`               // padding / margin
      + String.raw`|\bflex\b|\bgrid\b|\bstatic\b|\brelative\b`,
  );

  /** The `className` string of the JSX element whose class list contains `needle`. */
  function overlayTag(source: string, needle: string): string {
    const at = source.indexOf(needle);
    const opening = source.lastIndexOf('<div', at);
    return source.slice(opening, source.indexOf('>', source.indexOf('className', opening)) + 1);
  }

  it('marks every overlay aria-hidden, pointer-events-none and absolute inset-0', () => {
    const hero = read(`${LANDING_DIR}/LandingHero.tsx`);
    for (const overlay of [
      'animate-seam-sweep',
      'animate-plate-glint',
      'animate-aura-breathe',
      'animate-aura-drift',
    ]) {
      expect(hero.indexOf(overlay), overlay).toBeGreaterThan(-1);
      const tag = overlayTag(hero, overlay);
      expect(tag, overlay).toContain('aria-hidden="true"');
      expect(tag, overlay).toContain('pointer-events-none');
      expect(tag, overlay).toContain('absolute inset-0');
      expect(tag, overlay).not.toMatch(LAYOUT_UTILITY);
    }
  });

  it('keeps every transform inside the Tailwind keyframes, never inline', () => {
    for (const file of LANDING_FILES) {
      const source = withoutComments(read(file));
      // A `translate`/`scale`/`rotate` in the JSX would move a real box, or duplicate what the
      // keyframes already do where the reduced-motion rule cannot reach it.
      expect(source, file).not.toMatch(/\btransform:/);
      expect(source, file).not.toMatch(/\btranslate[XY]?\(/);
    }
  });

  it('gives every overlay class a paint rule, so the animation is not a no-op', () => {
    // `seam-sweep` and `plate-glint` both animate opacity and nothing else. An empty element with
    // no background therefore fades in and out invisibly: the markup, the keyframes and AC-161 all
    // stay green while the visitor sees nothing. The paint lives in `globals.css` because the
    // gradient needs a theme token, so this is the one place that can prove the two halves meet.
    // The ambient layers are painted by `.hero-aura` / `.hero-aura-drift` rather than by a class
    // named after their animation, so the rule name and the `animate-*` name differ here.
    const css = read('src/app/globals.css');
    for (const [overlay, rule] of [
      ['animate-seam-sweep', 'animate-seam-sweep'],
      ['animate-plate-glint', 'animate-plate-glint'],
      ['hero-aura', 'hero-aura'],
      ['hero-aura-drift', 'hero-aura-drift'],
    ]) {
      expect(css, overlay).toContain(`.${rule} {`);
      const body = css.slice(css.indexOf(`.${rule} {`));
      expect(body.slice(0, body.indexOf('}')), overlay).toContain('background:');
    }
  });

  it('gives both ambient layers a positioned host and a stacking context', () => {
    // Without `relative` the `absolute inset-0` layers resolve against the whole hero grid and
    // the light washes over the illustration; without `isolate` a negative z-index sinks behind
    // the page background and both layers disappear.
    const hero = read(`${LANDING_DIR}/LandingHero.tsx`);
    expect(hero).toContain('className="relative isolate"');
    expect(hero).toContain('-z-10');
  });
});

describe('AC-162: WARRIOR_STAGES drives the triptych, and its order is pinned', () => {
  it('renders the three captions from the constant, not from three hand-written list items', () => {
    const hexagon = read(`${LANDING_DIR}/LandingHexagon.tsx`);
    expect(hexagon).toContain('WARRIOR_STAGES.map(');
    // Exactly one `<li>` in the triptych: the one the map returns.
    const caption = hexagon.slice(
      hexagon.indexOf('<figcaption>'),
      hexagon.indexOf('</figcaption>'),
    );
    expect([...caption.matchAll(/<li\b/g)]).toHaveLength(1);
  });

  it('declares the three beats in reading order with distinct copy keys', () => {
    expect(WARRIOR_STAGES).toHaveLength(3);
    expect(WARRIOR_STAGES.map((beat) => beat.stage)).toEqual(['bare', 'powered', 'armored']);
    expect(WARRIOR_STAGES.map((beat) => beat.labelKey)).toEqual([
      'landing.hexagon.before',
      'landing.hexagon.stage.powered',
      'landing.hexagon.after',
    ]);
    expect(new Set(WARRIOR_STAGES.map((beat) => beat.labelKey)).size).toBe(3);
  });

  it('staggers the ignition and emphasises only the two ends', () => {
    expect(WARRIOR_STAGES.map((beat) => beat.delayMs)).toEqual([0, 140, 280]);
    expect(WARRIOR_STAGES.filter((beat) => beat.emphasis === 'end').map((beat) => beat.stage))
      .toEqual(['bare', 'armored']);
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
    expect(count('LandingBenchmarks.tsx', 'CTA_SECONDARY')).toBe(1);
    expect(count('LandingBenchmarks.tsx', 'CTA_PRIMARY')).toBe(0);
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
      for (const line of withoutComments(read(file)).split('\n')) {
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
    // The band is an alpha plate now, so the veil is 50 and the edge fade is a mask.
    expect(source).toContain('bg-bg opacity-50');
    expect(source).toContain('[mask-image:linear-gradient(180deg');
    // The old standalone `var(--bg)` gradient layer is deleted: it faded the same two edges the
    // mask already fades, and stacking both pinched the band into a thin strip (design P2-4).
    expect(source).not.toContain('linear-gradient(180deg,var(--bg)');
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

  it('scrolls wide furniture sideways instead of widening the page', () => {
    const benchmarks = read(`${LANDING_DIR}/LandingBenchmarks.tsx`);
    expect(benchmarks).toContain('overflow-x-auto');
    // rem, not px: the table is wider than a phone on purpose, and its wrapper scrolls.
    expect(benchmarks).toContain('min-w-[40rem]');
  });
});

describe('AC-144: no literal colour in the landing source', () => {
  it('paints everything from tokens, including the SVG and the inline styles', () => {
    const offenders = LANDING_FILES.filter((file) =>
      /#[0-9a-fA-F]{3,8}\b/.test(withoutComments(read(file))),
    );
    expect(offenders).toEqual([]);
  });
});

describe('AC-136 (the data half): the hexagon has six edges, each a shipped mechanism', () => {
  it('lists six distinct edges inside the radar scale', () => {
    expect(HEXAGON_AXES).toHaveLength(6);
    expect(new Set(HEXAGON_AXES.map((axis) => axis.id)).size).toBe(6);
    for (const axis of HEXAGON_AXES) {
      for (const level of [axis.base, axis.boosted]) {
        expect(level, axis.id).toBeGreaterThanOrEqual(0);
        expect(level, axis.id).toBeLessThanOrEqual(HEXAGON_SCALE_MAX);
      }
    }
  });

  it('is full on generation before the gateway touches it, and on nothing else', () => {
    for (const axis of HEXAGON_AXES) {
      if (axis.id === 'generation') {
        expect(axis.base).toBe(HEXAGON_SCALE_MAX);
        continue;
      }
      expect(axis.base, axis.id).toBe(1);
      expect(axis.boosted, axis.id).toBe(HEXAGON_SCALE_MAX);
    }
  });
});

describe('AC-135 / AC-138: the motion that hides content is bounded on every side', () => {
  it('starts the chart one frame after it is rewound, from named constants', () => {
    const chart = read(`${LANDING_DIR}/LandingBenchmarkChart.tsx`);
    expect(chart).toContain('STAGE_ONE_AFTER_MS = 30');
    expect(chart).toContain('LINK_MS + STAGGER_MS');
    expect(chart).toContain('useState<Stage>(SETTLED)');
    expect(chart).toContain('data-stage={stage}');
  });

  it('arms a reveal only after the three promises that protect visible content', () => {
    const hook = read(`${LANDING_DIR}/use-landing-motion.ts`);
    const arm = hook.indexOf('setArmed(true)');
    expect(arm).toBeGreaterThan(-1);
    expect(hook.indexOf("typeof IntersectionObserver === 'undefined'")).toBeLessThan(arm);
    expect(hook.indexOf('prefersReducedMotion(window)')).toBeLessThan(arm);
    expect(hook.indexOf('window.innerHeight * ENTRANCE_LINE_RATIO')).toBeLessThan(arm);
    expect(hook).toContain('observer.disconnect()');
    // The count-up is skipped outright under reduced motion rather than frozen at zero.
    expect(hook).toContain('if (!running || prefersReducedMotion(window)) return;');
  });

  it('writes the two reveal states and the three chart stages into globals.css', () => {
    const css = read('src/app/globals.css');
    expect(css).toContain(".landing-reveal[data-reveal='armed']");
    expect(css).toContain(".landing-reveal[data-reveal='shown']");
    expect(css).toContain("[data-stage='0'] .landing-link");
    expect(css).toContain("[data-stage='0'] .landing-own");
    expect(css).toContain("[data-stage='1'] .landing-late");
  });

  it('keeps the stylesheet durations equal to the TypeScript constants', () => {
    const motion = read(`${LANDING_DIR}/landing-motion.ts`);
    const reveal = motion.match(/REVEAL_MS = (\d+);/)?.[1];
    const link = motion.match(/LINK_MS = (\d+);/)?.[1];
    const css = read('src/app/globals.css');
    expect(reveal).toBeDefined();
    expect(link).toBeDefined();
    expect(css).toContain(`opacity ${reveal}ms cubic-bezier(0.16, 1, 0.3, 1)`);
    expect(css).toContain(`transform ${reveal}ms cubic-bezier(0.16, 1, 0.3, 1)`);
    expect(css).toContain(`transition: transform ${link}ms cubic-bezier(0.16, 1, 0.3, 1)`);
  });
});

describe('the page is not dressed in template chrome', () => {
  it('has no section eyebrow labels and numbers only what is really a sequence', () => {
    // An eyebrow above every heading restates what the header anchor already says, and
    // `01`..`06` in front of a set of cards claims an order that does not exist.
    const eyebrows = LANDING_FILES.filter((file) => read(file).includes('.eyebrow'));
    expect(eyebrows).toEqual([]);
    const numbered = LANDING_FILES.filter((file) => read(file).includes('padStart'));
    expect(numbered.map((file) => path.basename(file))).toEqual(['LandingRsi.tsx']);
    const sequences = LANDING_FILES.filter((file) => /<ol[\s>]/.test(read(file)));
    for (const file of numbered) expect(sequences, file).toContain(file);
  });
});
