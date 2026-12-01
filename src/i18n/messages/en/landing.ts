/**
 * The marketing landing page at `/`: English copy.
 *
 * Every string here is rendered by a component under `src/components/landing/`, so this
 * namespace is the only place the page's words live (`src/app/**` and `src/components/**` may
 * not contain copy - see `tests/ui/i18n-coverage.test.ts`).
 *
 * This round takes the namespace from 125 to 129 keys: 19 existing values rewritten and 4 keys
 * added. Every added key has a real render site, because `tests/unit/landing/copy.test.ts` fails
 * on a key that no component names.
 *
 * Deliberately absent, because a dictionary value cannot carry them:
 *  - the four evidence numbers (2 / 6 / 3 / 1) and the benchmark scores - English and Chinese
 *    would be identical, and `i18n-dictionary.test.ts` rejects an untranslated value. They live
 *    in `src/components/landing/` and are asserted against the code they describe;
 *  - model and benchmark names (`deepseek-flash`, `SWE-bench Verified`) - proper nouns, same
 *    reason. The two neutral rivals are translated, so they are the exception and live here.
 *  - the quickstart snippet - same reason, plus it is not prose.
 *
 * The benchmark sentences take `{placeholders}` (see `formatMessage`): which headline, which
 * badge and which method note the page shows is decided by the benchmark data, not by a person
 * editing this file, so the sentences have to be complete with the values filled in.
 */
export const landing = {
  // Metadata (the title goes through the root layout's `%s · AragonRouter` template).
  'landing.meta.title': 'RSI Evolution',
  'landing.meta.description':
    'A self-hosted AI gateway: dual-protocol relay, model routing, credential pools and egress. '
    + 'What each call taught is recorded and carried into the next request.',

  // Header
  'landing.nav.label': 'Landing navigation',
  'landing.nav.benchmarks': 'Benchmarks',
  'landing.nav.hexagon': 'Hexagon',
  'landing.nav.rsi': 'RSI Evolution',
  'landing.nav.platform': 'Platform',
  'landing.nav.quickstart': 'Get started',

  // Hero
  'landing.hero.title': 'RSI Evolution',
  'landing.hero.headline': 'Turn one model into a whole crew',
  'landing.hero.lead':
    'AragonRouter is a self-hosted AI gateway. A model knows how to continue text; on every call '
    + 'the gateway adds memory, experience, reflection, tools and a process, and the same model '
    + 'shows up with them next time.',
  'landing.hero.ctaPrimary': 'Open RSI Evolution',
  'landing.hero.ctaSecondary': 'Open the console',
  'landing.hero.note': 'Docs and install need no account. RSI Evolution does.',
  'landing.hero.hud.caption': 'One boosted request',
  'landing.hero.imageAlt':
    'Illustration: an armoured blocky robot on graphite, light-grey ceramic plates over its body, '
    + 'six plate seams lit jade, a hexagonal shield on its right arm',
  'landing.hero.figure.caption': 'An illustration, not a screenshot',
  'landing.hero.legend.armor': 'Six seams, six capabilities',

  // Benchmarks: the evidence. Headline, badge and method note are chosen by the data.
  'landing.benchmarks.title.matches': '{model} matches {reference} after evolution',
  'landing.benchmarks.title.near': '{model} comes close to {reference} after evolution',
  'landing.benchmarks.title.behind': '{model} on mainstream benchmarks, before and after',
  'landing.benchmarks.lead':
    'One model, one set of suites. Left is the stock score, right is the score with RSI Evolution, '
    + 'and the vertical line is the reference model.',
  'landing.benchmarks.badge.measured': 'Measured data',
  'landing.benchmarks.badge.illustrative': 'Illustrative data',
  'landing.benchmarks.rival.a': 'Mainstream model A',
  'landing.benchmarks.rival.b': 'Mainstream model B',
  'landing.benchmarks.chart.caption':
    'The axis is the score, from {min} to {max}. The vertical line is the score of {reference}; '
    + 'the hollow dots are other mainstream models.',
  'landing.benchmarks.legend.base': 'Stock model',
  'landing.benchmarks.legend.ours': 'With RSI Evolution',
  'landing.benchmarks.legend.reference': 'Reference',
  'landing.benchmarks.legend.competitor': 'Other mainstream models',
  'landing.benchmarks.row.gain': 'up {gain} pts',
  'landing.benchmarks.replay': 'Replay the animation',
  'landing.benchmarks.table.caption':
    'Scores of each model on mainstream benchmarks; higher is better',
  'landing.benchmarks.table.suite': 'Benchmark',
  'landing.benchmarks.table.delta': 'vs reference',
  'landing.benchmarks.method.title': 'Where these scores come from',
  'landing.benchmarks.method.measured':
    'Measured on {date} with {harness}, {samples} runs per suite.',
  'landing.benchmarks.method.illustrative':
    'The numbers here show the layout, not a measured run; this note disappears by itself once '
    + 'measured data is recorded.',
  'landing.benchmarks.trademark':
    'Benchmark and third-party model names belong to their respective owners and are used only '
    + 'to identify what is being compared.',
  'landing.benchmarks.cta': 'Try it on your own upstreams',

  // The hexagon: what a bare model has, and what the gateway adds on every call
  'landing.hexagon.title': 'It only knew how to generate tokens',
  'landing.hexagon.lead':
    'An LLM has exactly one native ability: continuing the text. The gateway does not swap the '
    + 'model; it adds the other five sides on every call, so the same machine shows up with '
    + 'memory, experience, reflection, tools and a process.',
  'landing.hexagon.edge.generation.name': 'Generation',
  'landing.hexagon.edge.generation.fact': 'The model’s own: read the text, continue the text.',
  'landing.hexagon.edge.memory.name': 'Memory',
  'landing.hexagon.edge.memory.fact':
    'What you asked it to keep, and what it judged worth keeping, returns to the context by '
    + 'relevance.',
  'landing.hexagon.edge.experience.name': 'Experience',
  'landing.hexagon.edge.experience.fact':
    'Approaches that keep working become genes; platform skills arrive as cards on every call.',
  'landing.hexagon.edge.reflection.name': 'Reflection',
  'landing.hexagon.edge.reflection.fact':
    'A fast model reviews the last turns, and the next one carries a course correction.',
  'landing.hexagon.edge.tools.name': 'Tools',
  'landing.hexagon.edge.tools.fact':
    'Images, video, speech and asset search: the gateway tells the agent how to call them and '
    + 'collect the result.',
  'landing.hexagon.edge.workflow.name': 'Process',
  'landing.hexagon.edge.workflow.fact':
    'Graph workflows trigger on the task and walk a multi-step process through the conversation.',
  'landing.hexagon.chart.label': 'Capability coverage',
  'landing.hexagon.chart.caption':
    'A coverage schematic: the area shows which mechanisms the gateway provides, not a '
    + 'performance score.',
  'landing.hexagon.before': 'Stock model',
  'landing.hexagon.stage.powered': 'Charging',
  'landing.hexagon.after': 'Fully armed',
  'landing.hexagon.seams': 'Six armour plates, six capability edges',
  'landing.hexagon.illustration.alt':
    'Illustration: the same robot in three states - on the left a matte bare body with one lit '
    + 'seam, in the middle standing on a hexagonal socket while a column of light feeds it, on the '
    + 'right with six plates closed, all six seams lit, shield and blade',

  // Platform: six capability cards
  'landing.platform.title': 'One gateway for every upstream you run',
  'landing.platform.lead':
    'Anthropic and OpenAI-compatible protocols, model routing, credential pools, airport '
    + 'egress, media capabilities and billing, all in one process, with the data staying '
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
    + 'cooldowns, and every state change leaves a trace.',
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
  'landing.rsi.title': 'Every request arrives with what the last one taught',
  'landing.rsi.acronym': 'RSI stands for Recursive Self-Improvement',
  'landing.rsi.lead':
    'Not fine-tuning, and not a different model. It records what worked on each call and hands '
    + 'it back on the next one.',
  'landing.rsi.steps.remember.title': 'Remember',
  'landing.rsi.steps.remember.body':
    'What you ask it to keep, and what it judges worth keeping, lands in your own memory '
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
  'landing.rsi.caption':
    'Every step of the loop can be turned off, inspected and exported on its own.',
  'landing.rsi.imageAlt':
    'Illustration: four rounded graphite guide slots arranged in a ring, joined by one '
    + 'continuous jade-green band; the slot at the top right is raised above the others and '
    + 'outlined in green',

  // Evidence: what can be counted in this repository
  'landing.proof.title': 'Not a concept deck. This already runs.',
  'landing.proof.lead': 'Every number below can be counted in this repository.',
  'landing.proof.facts.protocols': 'protocols',
  'landing.proof.facts.media': 'media capabilities',
  'landing.proof.facts.tiers': 'tiers',
  'landing.proof.facts.process': 'process, one database',
  'landing.proof.caption':
    'Screenshot of this project’s own console, with data produced by a local stub upstream.',
  'landing.proof.imageAlt':
    'Console overview: request counts, error rate, average latency and a usage chart',

  // Get started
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
  'landing.closing.title': 'Point it at your own upstreams and see what it becomes',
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
