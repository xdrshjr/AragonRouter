import {
  BookOpen,
  Boxes,
  BrainCircuit,
  Clapperboard,
  Globe2,
  Route,
  ScrollText,
  Server,
  Sparkles,
  Wand2,
  Workflow,
  type LucideIcon,
} from 'lucide-react';
import type { MessageKey } from '@/i18n/types';

/** One anchor the header links to. The `id` is both the `href` target and the section id. */
export interface LandingAnchor {
  id: 'benchmarks' | 'hexagon' | 'rsi' | 'platform' | 'quickstart';
  labelKey: MessageKey;
}

/** One capability card on `#platform`. */
export interface LandingCapability {
  /** Card order and React key; stable across releases. */
  id: 'gateway' | 'model-names' | 'credentials' | 'egress' | 'media' | 'observe';
  icon: LucideIcon;
  titleKey: MessageKey;
  bodyKey: MessageKey;
}

/** One leg of the RSI loop. */
export interface RsiStep {
  id: 'remember' | 'gene' | 'reflect' | 'inject';
  icon: LucideIcon;
  titleKey: MessageKey;
  bodyKey: MessageKey;
}

/** One promise under "it stays yours". */
export interface RsiPromise {
  id: 'toggle' | 'grant' | 'onboard' | 'holdout';
  labelKey: MessageKey;
}

/** A footer link. `href` must resolve to a route that exists. */
export interface LandingLink {
  href: string;
  labelKey: MessageKey;
}

/**
 * The three call-to-action class lists.
 *
 * `Button` is a `<button>` wrapper - `ButtonProps extends ButtonHTMLAttributes<
 * HTMLButtonElement>` (`src/components/ui/Button.tsx:30-41`) - so it has neither
 * `asChild` nor `href`, and wrapping one in a `Link` would nest a button inside an
 * anchor. This project's own precedent is a `Link` carrying the button classes
 * (`src/components/console/OverviewPanel.tsx:217-222`); the landing page follows it and
 * keeps the classes in constants so all five CTAs stay pixel-identical.
 *
 * `h-11` (44 px) can only come from here: `Button`'s size ladder stops at `h-10`
 * (40 px). The header CTA is deliberately 36 px instead, matching the console topbar.
 */
export const CTA_PRIMARY =
  'inline-flex h-11 min-h-11 items-center justify-center gap-2 rounded-md '
  + 'border border-transparent bg-brand px-5 text-sm font-medium text-on-brand '
  + 'transition-colors duration-150 ease-console hover:bg-brand-hover '
  + 'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 '
  + 'focus-visible:outline-brand';

export const CTA_SECONDARY =
  'inline-flex h-11 min-h-11 items-center justify-center gap-2 rounded-md '
  + 'border border-border-strong bg-surface-2 px-5 text-sm font-medium text-text '
  + 'transition-colors duration-150 ease-console hover:border-text-muted '
  + 'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 '
  + 'focus-visible:outline-brand';

export const CTA_HEADER =
  'inline-flex h-9 shrink-0 items-center justify-center gap-2 whitespace-nowrap rounded-md '
  + 'border border-transparent bg-brand px-3 text-sm font-medium text-on-brand '
  + 'transition-colors duration-150 ease-console hover:bg-brand-hover '
  + 'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 '
  + 'focus-visible:outline-brand';

/** The heading every section opens with: one size, one weight, balanced wrapping. */
export const SECTION_TITLE =
  'text-balance text-3xl font-semibold tracking-tight lg:text-4xl';

/** The paragraph under a section heading. */
export const SECTION_LEAD = 'mt-4 max-w-[65ch] text-lg leading-7 text-muted';

/** Routes the landing page links to; they exist, and the header and hero share them. */
export const PATHS = {
  /** The member surface this page is about. */
  rsi: '/console/agent',
  console: '/console',
  docs: '/console/docs',
  install: '/console/install',
  signIn: '/login',
} as const;

/**
 * The five anchors, in page order. The order is pinned by a test, and the page header shows
 * exactly these: the story reads evidence (`benchmarks`), what is added (`hexagon`), how it
 * happens (`rsi`), then the platform and the way in.
 */
export const ANCHORS: readonly LandingAnchor[] = [
  { id: 'benchmarks', labelKey: 'landing.nav.benchmarks' },
  { id: 'hexagon', labelKey: 'landing.nav.hexagon' },
  { id: 'rsi', labelKey: 'landing.nav.rsi' },
  { id: 'platform', labelKey: 'landing.nav.platform' },
  { id: 'quickstart', labelKey: 'landing.nav.quickstart' },
];

export const CAPABILITIES: readonly LandingCapability[] = [
  {
    id: 'gateway',
    icon: Route,
    titleKey: 'landing.platform.items.gateway.title',
    bodyKey: 'landing.platform.items.gateway.body',
  },
  {
    id: 'model-names',
    icon: Boxes,
    titleKey: 'landing.platform.items.names.title',
    bodyKey: 'landing.platform.items.names.body',
  },
  {
    id: 'credentials',
    icon: Server,
    titleKey: 'landing.platform.items.pool.title',
    bodyKey: 'landing.platform.items.pool.body',
  },
  {
    id: 'egress',
    icon: Globe2,
    titleKey: 'landing.platform.items.egress.title',
    bodyKey: 'landing.platform.items.egress.body',
  },
  {
    id: 'media',
    icon: Clapperboard,
    titleKey: 'landing.platform.items.media.title',
    bodyKey: 'landing.platform.items.media.body',
  },
  {
    id: 'observe',
    icon: ScrollText,
    titleKey: 'landing.platform.items.observe.title',
    bodyKey: 'landing.platform.items.observe.body',
  },
];

export const RSI_STEPS: readonly RsiStep[] = [
  {
    id: 'remember',
    icon: BookOpen,
    titleKey: 'landing.rsi.steps.remember.title',
    bodyKey: 'landing.rsi.steps.remember.body',
  },
  {
    id: 'gene',
    icon: Sparkles,
    titleKey: 'landing.rsi.steps.gene.title',
    bodyKey: 'landing.rsi.steps.gene.body',
  },
  {
    id: 'reflect',
    icon: BrainCircuit,
    titleKey: 'landing.rsi.steps.reflect.title',
    bodyKey: 'landing.rsi.steps.reflect.body',
  },
  {
    id: 'inject',
    icon: Route,
    titleKey: 'landing.rsi.steps.inject.title',
    bodyKey: 'landing.rsi.steps.inject.body',
  },
];

export const RSI_PROMISES: readonly RsiPromise[] = [
  { id: 'toggle', labelKey: 'landing.rsi.trust.toggle' },
  { id: 'grant', labelKey: 'landing.rsi.trust.grant' },
  { id: 'onboard', labelKey: 'landing.rsi.trust.onboard' },
  { id: 'holdout', labelKey: 'landing.rsi.trust.holdout' },
];

/** Each module connects its label to a chest socket in the diagram's 400 x 360 view. */
export interface RobotModule {
  id: string;
  icon: LucideIcon;
  nameKey: MessageKey;
  factKey: MessageKey;
  wire: string;
  port: readonly [number, number];
}

export const ROBOT_MODULES: readonly RobotModule[] = [
  {
    id: 'generation',
    icon: Sparkles,
    nameKey: 'landing.hexagon.edge.generation.name',
    factKey: 'landing.hexagon.edge.generation.fact',
    wire: 'M0 60 H54 L85 91 V150 L124 189 H199 L213 203',
    port: [213, 203],
  },
  {
    id: 'memory',
    icon: BookOpen,
    nameKey: 'landing.hexagon.edge.memory.name',
    factKey: 'landing.hexagon.edge.memory.fact',
    wire: 'M0 180 H102 L125 203 L191 203',
    port: [191, 203],
  },
  {
    id: 'experience',
    icon: Wand2,
    nameKey: 'landing.hexagon.edge.experience.name',
    factKey: 'landing.hexagon.edge.experience.fact',
    wire: 'M0 300 H54 L124 230 L193 230',
    port: [193, 230],
  },
  {
    id: 'tools',
    icon: Clapperboard,
    nameKey: 'landing.hexagon.edge.tools.name',
    factKey: 'landing.hexagon.edge.tools.fact',
    wire: 'M400 60 H353 L320 93 V157 L286 191 H249 L237 203',
    port: [237, 203],
  },
  {
    id: 'reflection',
    icon: BrainCircuit,
    nameKey: 'landing.hexagon.edge.reflection.name',
    factKey: 'landing.hexagon.edge.reflection.fact',
    wire: 'M400 180 H325 L275 230 L239 230',
    port: [239, 230],
  },
  {
    id: 'workflow',
    icon: Workflow,
    nameKey: 'landing.hexagon.edge.workflow.name',
    factKey: 'landing.hexagon.edge.workflow.fact',
    wire: 'M400 300 H302 L232 250 H216 L216 230',
    port: [216, 230],
  },
];

/**
 * Decorative product-UI motif on the hero stage (`aria-hidden`). Protocol strings and sample
 * values, not copy: this is what the response header of a boosted request really carries
 * (README §17.4), and it is the same in both languages.
 */
export const HERO_HUD = {
  model: 'deepseek-flash',
  applied: 'reflection; gene=2; memory=3',
  status: '200 OK',
  elapsed: '1.8 s',
} as const;

/**
 * The one code sample on the page. It lives here, never as JSX text: the copy scanner
 * treats a JSX text node as copy (`tests/ui/i18n-coverage.test.ts`), and a shell
 * pipeline is not translatable prose.
 *
 * The host is `your-router.example` on purpose - no real domain, no real address and
 * nothing that looks like a key. Its `/api/v1/messages` path is the single `/api/`
 * literal the landing page is allowed to contain: it is the step the snippet teaches,
 * and a whitelist that excluded it would forbid the page from showing how to call the
 * gateway at all.
 */
export const QUICKSTART_SNIPPET = [
  'curl https://your-router.example/api/v1/messages \\',
  '  -H "x-api-key: $ARAGON_API_KEY" \\',
  '  -H "anthropic-version: 2023-06-01" \\',
  '  -H "content-type: application/json" \\',
  '  -d \'{"model":"your-public-model","max_tokens":64,',
  '       "messages":[{"role":"user","content":"hello"}]}\'',
].join('\n');

/**
 * The company signature in the footer.
 *
 * A proper noun, so it does not go through the dictionary: both languages spell it the same and
 * `tests/ui/i18n-dictionary.test.ts` rejects a value that does not differ between them. The
 * sentence around it (`landing.footer.hq`) is translatable and does live in the dictionary.
 */
export const COMPANY = {
  name: 'Aragon AI Team',
  /** ISO 3166 subdivision, for the `<address>`-shaped semantics and future structured data. */
  region: 'New York, United States',
} as const;

export const FOOTER_LINKS: readonly LandingLink[] = [
  { href: PATHS.docs, labelKey: 'landing.footer.docs' },
  { href: PATHS.install, labelKey: 'landing.footer.install' },
  { href: PATHS.signIn, labelKey: 'landing.footer.signIn' },
  { href: PATHS.console, labelKey: 'landing.footer.console' },
];
