/**
 * The marketing landing page at `/`: English copy.
 *
 * Every string here is rendered by a component under `src/components/landing/`, so this
 * namespace is the only place the page's words live (`src/app/**` and `src/components/**` may
 * not contain copy - see `tests/ui/i18n-coverage.test.ts`).
 *
 * The benchmark sentences take `{placeholders}` (see `formatMessage`): which headline, which
 * badge and which method note the page shows is decided by the benchmark data, not by a person
 * editing this file, so the sentences have to be complete with the values filled in.
 */
export const landing = {
  // Metadata (the title goes through the root layout's `%s · AragonRouter` template).
  'landing.meta.title': 'AragonRouter — RSI Self-Evolution and Agent Capabilities',
  'landing.meta.description':
    'Equip your agent with skills, tools and workflows. AragonRouter uses recursive self-improvement to bring feedback and accepted techniques into future requests.',

  // Header
  'landing.nav.label': 'Page navigation',
  'landing.nav.benchmarks': 'Benchmarks',
  'landing.nav.hexagon': 'Agent capabilities',
  'landing.nav.rsi': 'Self-evolution',
  'landing.nav.platform': 'Infrastructure',
  'landing.nav.quickstart': 'Quickstart',

  // Hero
  'landing.hero.title': 'RSI self-evolution',
  'landing.hero.positioning': 'RSI self-evolution for AI agents',
  'landing.hero.headline': 'Equip your agent to take on more tasks and improve with experience.',
  'landing.hero.workflow': 'Break complex tasks into steps and execute them in sequence.',
  'landing.hero.tools': 'Call connected tools for tasks such as generating artwork.',
  'landing.hero.feedback': 'Use tool feedback to detect errors and adjust subsequent steps.',
  'landing.hero.skills': 'Save approved methods as skills for similar tasks.',
  'landing.hero.ctaPrimary': 'Open RSI workspace',
  'landing.hero.ctaSecondary': 'Explore the six capabilities',
  'landing.hero.note':
    'The setup guide is public. Sign in to the RSI workspace to choose when learning starts.',
  'landing.hero.hud.caption': 'Example request',
  'landing.hero.imageAlt': 'An ivory switchboard robot plugs a blue cable into the six-port panel on its chest.',
  'landing.hero.figure.caption': 'The switchboard illustration',
  'landing.hero.legend.armor': 'One port per capability',

  // Benchmarks: the evidence. Headline, badge and method note are chosen by the data.
  'landing.benchmarks.title.example': 'How does the same model perform with RSI?',
  'landing.benchmarks.title.matches': 'On these tasks, {model} draws level with {reference}',
  'landing.benchmarks.title.near': 'How close does {model} come to {reference} on the same tasks?',
  'landing.benchmarks.title.behind': 'How does {model} score with RSI enabled?',
  'landing.benchmarks.lead':
    'Each row is one benchmark. Start with the two dots for the same model, before and after RSI. The vertical mark gives you the reference model’s score.',
  'landing.benchmarks.source.measured': 'Scores measured in this run',
  'landing.benchmarks.source.reference': 'Illustrative scores showing how to read the comparison.',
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
  'landing.benchmarks.method.title': 'About this comparison',
  'landing.benchmarks.method.measured':
    'Measured on {date} with {harness}, {samples} runs per suite.',
  'landing.benchmarks.trademark':
    'Benchmark and model names identify the entries in this comparison. Trademarks belong to their respective owners.',
  'landing.benchmarks.cta': 'Try your own model',

  // The hexagon: what a bare model has, and what the gateway adds on every call
  'landing.hexagon.title': 'One model, six capabilities',
  'landing.hexagon.lead': 'Your agent can use the wording you chose and the techniques you taught it on the next brief. When the copy needs artwork, it can make that too.',
  'landing.hexagon.edge.generation.name': 'Draft the copy',
  'landing.hexagon.edge.generation.fact': 'Give it the product highlights and it writes a poster headline and a first draft.',
  'landing.hexagon.edge.memory.name': 'Remember your wording',
  'landing.hexagon.edge.memory.fact': 'The next poster uses the product name you approved.',
  'landing.hexagon.edge.experience.name': 'Reuse what worked',
  'landing.hexagon.edge.experience.fact': 'A layout trick you saved is ready for the next poster in the series.',
  'landing.hexagon.edge.tools.name': 'Create the artwork',
  'landing.hexagon.edge.tools.fact': 'Connect an image service and your agent can request artwork to match the copy and retrieve the image.',
  'landing.hexagon.edge.reflection.name': 'Spot problems',
  'landing.hexagon.edge.reflection.fact': 'If the image tool keeps returning errors, Skill Router prompts the agent to check its settings.',
  'landing.hexagon.edge.workflow.name': 'Follow the workflow',
  'landing.hexagon.edge.workflow.fact': 'With a workflow for copy, artwork and review, the agent knows which step comes next.',
  'landing.hexagon.illustration.alt': 'A switchboard robot with six chest sockets, each linked to a task it can help with on a poster brief.',

  // Platform: six capability cards
  'landing.platform.title': 'Connect the models and tools your agent needs',
  'landing.platform.lead':
    'Connect model providers and media tools on your own server and give the agent one gateway address. Check the console to see which provider served a request, how long it took and what it used.',
  'landing.platform.items.gateway.title': 'Two API formats',
  'landing.platform.items.gateway.body':
    'Use an Anthropic or OpenAI-compatible client. Streamed replies arrive as the model writes them.',
  'landing.platform.items.names.title': 'Stable model names',
  'landing.platform.items.names.body':
    'Give clients one model name. Behind it, switch providers or distribute requests across several of them.',
  'landing.platform.items.pool.title': 'Provider keys',
  'landing.platform.items.pool.body':
    'Keys are encrypted in storage and masked in the console. Check the history to see which key failed and when it entered cooldown.',
  'landing.platform.items.egress.title': 'Outbound connections',
  'landing.platform.items.egress.body':
    'Connect directly or use a proxy pool. If the selected pool has no healthy nodes, the gateway returns an error to keep your server IP private.',
  'landing.platform.items.media.title': 'Media generation and search',
  'landing.platform.items.media.body':
    'Once an admin connects a media provider, members can use their quota to generate images, video and speech, or search for images, clips and sounds.',
  'landing.platform.items.observe.title': 'Usage and billing',
  'landing.platform.items.observe.body':
    'Each request has a log entry with its model, provider, latency and usage. You can also check plans and subscriptions in the console.',

  // RSI Evolution: the loop and the four promises
  'landing.rsi.title': 'Put this task’s hard-won lessons to work on the next one',
  'landing.rsi.acronym': 'RSI stands for Recursive Self-Improvement.',
  'landing.rsi.lead':
    'If an image request keeps failing, sending it again wastes a turn. With reflection enabled, RSI can read the tool feedback and suggest checking the parameters. Once you find a fix, save it for the next task that runs into the same issue.',
  'landing.rsi.steps.remember.title': 'Keep the task context',
  'landing.rsi.steps.remember.body':
    'Keep details that will matter again, such as where the poster will appear and its dimensions. You can inspect, pin or delete these memories.',
  'landing.rsi.steps.gene.title': 'Capture a reusable technique',
  'landing.rsi.steps.gene.body':
    'RSI calls a reusable piece of experience a gene. A proposed skill goes to your inbox so you can accept, edit or discard it.',
  'landing.rsi.steps.reflect.title': 'Spot where the task went off track',
  'landing.rsi.steps.reflect.body':
    'A fast model reviews recent turns and tool feedback. If the agent overlooked an error, it can suggest a correction for the next turn.',
  'landing.rsi.steps.inject.title': 'Use the lesson on the next call',
  'landing.rsi.steps.inject.body':
    'When a similar task comes up, RSI adds relevant published genes and memories to the request, giving the agent a promising place to start.',
  'landing.rsi.trust.title': 'You decide which lessons stick',
  'landing.rsi.trust.toggle':
    'Turn learning off to forward requests without adding memories or skills.',
  'landing.rsi.trust.grant':
    'Admins can enable memory, genes and reflection separately for each model.',
  'landing.rsi.trust.onboard': 'Learning starts off. You turn it on when you finish setup.',
  'landing.rsi.trust.holdout':
    'Compare daily results with a holdout group to see whether reflection helps. The totals exclude conversation text.',
  'landing.rsi.cta': 'Open the RSI workspace',
  'landing.rsi.caption':
    'In the workspace, review activity, approve proposed skills and preview the experience a future request would receive.',
  'landing.rsi.imageAlt': 'A blue cable loops around the robot, linking a memory card, a skill rack, an inspection lens and a return socket.',

  // Poster layout example
  'landing.proof.label': 'Example task',
  'landing.proof.title': 'One less revision on the next poster',
  'landing.proof.before.title': 'The first poster',
  'landing.proof.before.body':
    'You ask your agent for a portrait version of a square poster. It crops the artwork and cuts off half the headline. “Give the headline room,” you tell it. “Lay it out again for portrait.”',
  'landing.proof.skill.title': 'A skill worth keeping',
  'landing.proof.skill.proposal': 'The agent suggests saving your correction as a layout skill.',
  'landing.proof.skill.rule':
    'When the format changes, lay out the headline and subject at the new size before generating the artwork.',
  'landing.proof.skill.accepted': 'You accept the skill in your RSI inbox.',
  'landing.proof.after.title': 'The next poster',
  'landing.proof.after.body':
    '“Make a portrait version of this one, too.” This time RSI includes the skill you accepted. The agent places the headline before it calls the image tool.',

  // Get started
  'landing.quickstart.title': 'Run your first task with the client you already use',
  'landing.quickstart.lead':
    'Already using an Anthropic or OpenAI-compatible SDK? Start with that client and a gateway connected to a provider.',
  'landing.quickstart.step1.title': 'Create a client key',
  'landing.quickstart.step1.body':
    'Create an ar- key under My credentials. Copy the full key when it appears because you’ll only see it once.',
  'landing.quickstart.step2.title': 'Set the gateway address',
  'landing.quickstart.step2.body':
    'Set the client’s base URL to your gateway, enter the new key and send a message as usual.',
  'landing.quickstart.step3.title': 'Find your request in the logs',
  'landing.quickstart.step3.body':
    'Check the model, provider and usage. Then open the RSI workspace to enable learning and review skills proposed during later tasks.',
  'landing.quickstart.codeLabel': 'Example request',
  'landing.quickstart.docs': 'Read the API guide',
  'landing.quickstart.install': 'Set up with an agent',

  // Closing call to action
  'landing.closing.title': 'Give your agent a task you do often',
  'landing.closing.lead':
    'Try your next launch poster. Connect the tools it needs, run your usual workflow and open the workspace to see which lessons are worth keeping.',
  'landing.closing.cta': 'Open the RSI workspace',
  'landing.closing.secondary': 'Read the setup guide',
  'landing.closing.imageAlt': 'Two blue cables run across the bottom of the frame to a robot plugging into a socket on the right.',

  // Footer
  'landing.footer.navLabel': 'Footer navigation',
  'landing.footer.security':
    'Requests go to the providers you configure. Stored keys are encrypted. This page collects no visitor data.',
  'landing.footer.hq': 'Headquartered in New York',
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
