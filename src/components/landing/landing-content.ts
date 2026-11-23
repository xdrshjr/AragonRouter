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
  type LucideIcon,
} from 'lucide-react';
import type { MessageKey } from '@/i18n/types';

/**
 * Every constant the landing page renders, and no copy.
 *
 * The words come from the `landing` i18n namespace; this module only holds the words'
 * *addresses* (keys), the icon for each card, the anchor ids, the four numbers the page
 * claims and the one code snippet. Two rules shaped that split:
 *
 *  - A dictionary value must differ between the two languages and must contain Han
 *    characters in Chinese (`tests/ui/i18n-dictionary.test.ts`), so `2` / `6` / `3` / `1`
 *    cannot be keys. They live in {@link FACTS} instead, where a test can compare them
 *    with the code they describe.
 *  - Only the eighteen icons `src/components/console/nav.ts` already imports from
 *    `lucide-react@0.468` may be used: those names are the ones this repository has
 *    compiled against, so a stray icon cannot break the build.
 */

/** One anchor the header links to. The `id` is both the `href` target and the section id. */
export interface LandingAnchor {
  id: 'platform' | 'rsi' | 'quickstart';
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

/** A number the page claims; asserted against the code it describes. */
export interface LandingFact {
  id: 'protocols' | 'media' | 'tiers' | 'process';
  value: number;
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

/** Routes the landing page links to; they exist, and the header and hero share them. */
export const PATHS = {
  /** The member surface this page is about. */
  rsi: '/console/agent',
  console: '/console',
  docs: '/console/docs',
  install: '/console/install',
  signIn: '/login',
} as const;

export const ANCHORS: readonly LandingAnchor[] = [
  { id: 'platform', labelKey: 'landing.nav.platform' },
  { id: 'rsi', labelKey: 'landing.nav.rsi' },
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

/**
 * The four numbers the page claims.
 *
 * `value` is a number rather than an i18n key for two reasons: a dictionary value has to
 * differ between languages and contain Han characters, which `2` cannot; and keeping it
 * here lets `tests/unit/landing/copy.test.ts` count the thing it describes - protocol
 * entry points, capability ids, tier members, processes - so the page cannot quietly
 * become a lie.
 */
export const FACTS: readonly LandingFact[] = [
  { id: 'protocols', value: 2, labelKey: 'landing.proof.facts.protocols' },
  { id: 'media', value: 6, labelKey: 'landing.proof.facts.media' },
  { id: 'tiers', value: 3, labelKey: 'landing.proof.facts.tiers' },
  { id: 'process', value: 1, labelKey: 'landing.proof.facts.process' },
];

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

export const FOOTER_LINKS: readonly LandingLink[] = [
  { href: PATHS.docs, labelKey: 'landing.footer.docs' },
  { href: PATHS.install, labelKey: 'landing.footer.install' },
  { href: PATHS.signIn, labelKey: 'landing.footer.signIn' },
  { href: PATHS.console, labelKey: 'landing.footer.console' },
];
