/**
 * The marketing landing page at `/`: English copy.
 *
 * Every string here is rendered by a server component under `src/components/landing/`,
 * so this namespace is the only place the page's words live (`src/app/**` and
 * `src/components/**` may not contain copy - see `tests/ui/i18n-coverage.test.ts`).
 *
 * Deliberately absent, because a dictionary value cannot carry them:
 *  - the four evidence numbers (2 / 6 / 3 / 1) - English and Chinese would be identical,
 *    and `i18n-dictionary.test.ts` rejects an untranslated value. They live in
 *    `src/components/landing/landing-content.ts` and are asserted against the code.
 *  - the quickstart snippet - same reason, plus it is not prose.
 *
 * No `{placeholder}` is used: every sentence is a complete static rendering.
 */
export const landing = {
  // Metadata (the title goes through the root layout's `%s · AragonRouter` template).
  'landing.meta.title': 'RSI Evolution',
  'landing.meta.description':
    'A self-hosted AI gateway: dual-protocol relay, model routing, credential pools and egress — '
    + 'distilling each experience into genes and memories for the next request.',

  // Header
  'landing.nav.label': 'Landing navigation',
  'landing.nav.platform': 'Platform',
  'landing.nav.rsi': 'RSI Evolution',
  'landing.nav.quickstart': 'Get started',

  // Hero
  'landing.hero.chip': 'RSI Evolution · shipped',
  'landing.hero.title': 'RSI Evolution',
  'landing.hero.lead':
    'AragonRouter is a single-process, self-hosted AI gateway. While you use it, it distils '
    + 'each experience into genes and memories and carries them into your next request. '
    + 'That is RSI Evolution.',
  'landing.hero.ctaPrimary': 'Open RSI Evolution',
  'landing.hero.ctaSecondary': 'Open the console',
  'landing.hero.note': 'Docs and install need no account. RSI Evolution does.',
  'landing.hero.imageAlt':
    'Illustration: a graphite plate in three-quarter view; one jade-green channel enters from '
    + 'the left, meets a circular machined junction, and splits into three channels, one of '
    + 'which curves back into a milled well in the plate surface',

  // Platform: six capability cards
  'landing.platform.eyebrow': 'Platform',
  'landing.platform.title': 'One gateway for every upstream you run',
  'landing.platform.lead':
    'Anthropic and OpenAI-compatible protocols, model routing, credential pools, airport '
    + 'egress, media capabilities and billing — all in one process, with the data staying '
    + 'on your machine.',
  'landing.platform.items.gateway.title': 'Dual-protocol relay',
  'landing.platform.items.gateway.body':
    'One upstream credential serves both client families; streaming responses pass through '
    + 'chunk by chunk, never buffered whole.',
  'landing.platform.items.names.title': 'Public model names',
  'landing.platform.items.names.body':
    'One name for the client, a pool of targets behind it: failover, round-robin or '
    + 'weighted, with cooling targets moved to the back.',
  'landing.platform.items.pool.title': 'Credential pools and health',
  'landing.platform.items.pool.body':
    'Upstream keys are encrypted at rest and listed as masked hints; failures count toward '
    + 'cooldowns, and every state change is visible to administrators.',
  'landing.platform.items.egress.title': 'Airport egress',
  'landing.platform.items.egress.body':
    'Subscription sync and node health probes. Direct by default; when the pool is empty it '
    + 'fails loudly instead of falling back to the server IP.',
  'landing.platform.items.media.title': 'AI media capabilities',
  'landing.platform.items.media.body':
    'Image, video and speech generation plus image, video and sound search. An administrator '
    + 'configures upstreams and keys; members use their tier and daily quota.',
  'landing.platform.items.observe.title': 'Observability and billing',
  'landing.platform.items.observe.body':
    'One log line per relay with model, upstream, latency and usage; plans, tiers and '
    + 'subscriptions speak the same schema.',

  // RSI Evolution: the loop and the four promises
  'landing.rsi.eyebrow': 'RSI Evolution',
  'landing.rsi.acronym': 'RSI stands for Recursive Self-Improvement',
  'landing.rsi.lead':
    'It is not another chat window. It stores what a model should know about you, then puts '
    + 'it back into the model’s own context at the right moment.',
  'landing.rsi.steps.remember.title': 'Remember',
  'landing.rsi.steps.remember.body':
    'What you ask it to keep - and what it judges worth keeping - lands in your own memory '
    + 'table: pinnable, exportable, deletable.',
  'landing.rsi.steps.gene.title': 'Distil into genes',
  'landing.rsi.steps.gene.body':
    'Approaches that keep working become knowledge or skill entries; one row per '
    + 'fingerprint, with a revision history per edit.',
  'landing.rsi.steps.reflect.title': 'Reflect',
  'landing.rsi.steps.reflect.body':
    'A fast model periodically reviews what worked and what did not. The output is a '
    + 'suggestion, never a silent rewrite of your data.',
  'landing.rsi.steps.inject.title': 'Carry it forward',
  'landing.rsi.steps.inject.body':
    'Matching genes and memories enter the context in a fixed envelope; the log records how '
    + 'many, never their text.',
  'landing.rsi.trust.title': 'It stays yours',
  'landing.rsi.trust.toggle':
    'A master switch is yours: off means byte-for-byte zero influence on requests.',
  'landing.rsi.trust.grant':
    'Administrators decide per model whether reflection, genes and memories apply; an '
    + 'unconfigured model leaves no trace.',
  'landing.rsi.trust.onboard':
    'Learning stays off until you finish onboarding, so nothing is learned behind your back.',
  'landing.rsi.trust.holdout':
    'Whether reflection helps is answered by a holdout comparison; the measurement '
    + 'aggregates per day and holds no content.',
  'landing.rsi.cta': 'Open RSI Evolution',
  'landing.rsi.caption': 'Every step of the loop can be turned off, inspected and exported on its own.',
  'landing.rsi.imageAlt':
    'Illustration: four rounded graphite guide slots arranged in a ring, joined by one '
    + 'continuous jade-green band; the slot at the top right is raised above the others and '
    + 'outlined in green',

  // Evidence
  'landing.proof.eyebrow': 'Evidence',
  'landing.proof.title': 'Not a concept deck — this already runs',
  'landing.proof.lead': 'Every claim below can be counted in this repository.',
  'landing.proof.facts.protocols': 'protocols',
  'landing.proof.facts.media': 'media capabilities',
  'landing.proof.facts.tiers': 'tiers',
  'landing.proof.facts.process': 'process, one database',
  'landing.proof.caption':
    'Screenshot of this project’s own console, with data produced by a local stub upstream.',
  'landing.proof.imageAlt':
    'Console overview: request counts, error rate, average latency and a usage chart',

  // Get started
  'landing.quickstart.eyebrow': 'Get started',
  'landing.quickstart.title': 'Three steps to your first request',
  'landing.quickstart.lead':
    'No SDK changes: if it speaks the Anthropic or OpenAI protocol, the gateway understands it.',
  'landing.quickstart.step1.title': 'Issue a key',
  'landing.quickstart.step1.body':
    'Create an ar- client key under your own credentials; the plaintext is shown once.',
  'landing.quickstart.step2.title': 'Point your client at the gateway',
  'landing.quickstart.step2.body':
    'Swap in the gateway URL and this key; the rest of the request body stays as it is.',
  'landing.quickstart.step3.title': 'See it in the logs',
  'landing.quickstart.step3.body':
    'One line per relay with the model, the real upstream, latency and token usage.',
  'landing.quickstart.codeLabel': 'Minimal request',
  'landing.quickstart.docs': 'Read the full API reference',
  'landing.quickstart.install': 'Let an agent install itself',

  // Closing call to action
  'landing.closing.title': 'Start your first evolution',
  'landing.closing.lead':
    'One process, one database file, your own upstream credentials. Deploy it to your '
    + 'machine and let it start learning.',
  'landing.closing.cta': 'Open the console',
  'landing.closing.secondary': 'Read the docs',
  'landing.closing.imageAlt':
    'Detail of the graphite plate: the jade-green junction and the channels radiating from it',

  // Footer
  'landing.footer.navLabel': 'Footer navigation',
  'landing.footer.builtWith': 'Next.js 15 · TypeScript · SQLite (node:sqlite) · single process',
  'landing.footer.security':
    'Requests are relayed to the upstreams you configure, and credentials are encrypted at '
    + 'rest. This page collects no visitor data.',
  'landing.footer.docs': 'API reference',
  'landing.footer.install': 'Install',
  'landing.footer.signIn': 'Sign in',
  'landing.footer.console': 'Console',

  // Footer language switch. Three keys and not one picker: the control is two mutually
  // exclusive buttons, so each button needs its own word for its own language.
  'landing.footer.localeLabel': 'Language',
  'landing.footer.localeZh': 'Chinese',
  'landing.footer.localeEn': 'English',
} as const;
