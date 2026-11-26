import type { EgressPlan } from '@/lib/egress';

/**
 * Structural constants of the agent layer (spec 6.2). Policy that an administrator may tune
 * lives in `agent_config`; anything here is a fixed property of the design.
 */

/** Version tag printed inside the injected envelope: bump it with any wording change. */
export const AGENT_BLOCK_VERSION = 'v1-2026-11';

/** Used only when the envelope carries organization guidance, so guidance-free envelopes keep their bytes. */
export const AGENT_BLOCK_VERSION_ORG = 'v1-2026-11+org';

/** Used only when the envelope carries a capability block, so other envelopes keep their bytes. */
export const AGENT_BLOCK_VERSION_CAP = 'v1-2026-11+cap';
export const AGENT_BLOCK_VERSION_ORG_CAP = 'v1-2026-11+org+cap';

/** Used only when the envelope carries skill cards (spec SK 5.4.2), appended after +org and +cap. */
export const AGENT_BLOCK_VERSION_SKILL = 'v1-2026-11+sk';
export const AGENT_BLOCK_VERSION_ORG_SKILL = 'v1-2026-11+org+sk';
export const AGENT_BLOCK_VERSION_CAP_SKILL = 'v1-2026-11+cap+sk';
export const AGENT_BLOCK_VERSION_ORG_CAP_SKILL = 'v1-2026-11+org+cap+sk';

/** Printed in the skill block: bump it with any wording change of the cards. */
export const SKILL_CARD_VERSION = 'sk-v1';

/** Printed in the graph segment; the envelope tag gains +gw when it rides along (spec GW 2.5). */
export const GRAPH_CARD_VERSION = 'gw-v1';

/** The one suffix the envelope version tag gains for the graph segment, always appended last. */
export const AGENT_BLOCK_VERSION_GRAPH_SUFFIX = '+gw';

/** Printed in the capability block: bump it with any wording change of the cards. */
export const CAPABILITY_CARD_VERSION = 'cap-v1';

/** Printed in directive cards and reminders (round 2): "the gateway judged that this task needs it". */
export const CAPABILITY_CARD_VERSION_DIRECTIVE = 'cap-v2';

/** The task-intake triage prompt (spec CA2 appendix F). */
export const INTAKE_PROMPT_VERSION = 'intake-v1-2026-11';

/** The reflection prompt that also asks the capability question (spec CA appendix B). */
export const REVIEW_PROMPT_VERSION_CAP = 'review-v2-cap-2026-11';

export const MEMORY_COMMAND_PREFIXES: readonly string[] = [
  '#记住 ',
  '#记住：',
  '#remember ',
] as const;

/** Non-ASCII characters cost two budget units so Chinese is not silently three times cheaper. */
export const NON_ASCII_UNITS = 2;

export const AGENT_LIMITS = {
  digestMaxChars: 4000,
  goalChars: 500,
  turnTailChars: 600,
  toolArgChars: 120,
  toolResultPreviewChars: 160,
  userTextChars: 400,
  assistantTextChars: 600,
  lastUserChars: 1000,
  learnDigestMaxChars: 5000,
  learnFrames: 6,
  maxParsedMessages: 40,
  responseTailChars: 2000,
  responseBufferBytes: 2 * 1024 * 1024,
  fastResponseBytes: 64 * 1024,
  reviewOutputTokens: 512,
  learnOutputTokens: 1024,
  conversationHintMax: 64,
  pinnedMemoryCap: 10,
  pendingMemoryCap: 50,
  candidateGeneCap: 50,
  geneRevisionKeep: 10,
  maxProposals: 3,
  minConfidence: 0.6,
  searchBudgetMs: 80,
  conversationStateCap: 5000,
  conversationStateTtlMs: 30 * 60_000,
  pendingReviewCap: 2000,
  queueCap: 64,
  reviewStaleMs: 30_000,
  jobTimeoutMs: 20_000,
  indexCacheTtlMs: 60_000,
  indexUserCap: 200,
  indexRowCap: 2000,
  bookkeepingCap: 2000,
  bookkeepingBatch: 200,
  bookkeepingFlushMs: 2000,
  skipRunWindowMs: 10 * 60_000,
  tombstoneDays: 30,
  usageRetentionDays: 90,
  auditRetentionDays: 365,
  runsPerUserCap: 5000,
  maintenanceBatch: 500,
  learnGapTurns: 4,
  learnEveryTurns: 10,
  importMaxItems: 200,
  importMaxBytes: 1024 * 1024,
  /* ---- iteration 2 (spec P2-15): never reuse importMaxBytes / importMaxItems, they belong to memory import ---- */
  preflightMaxInFlight: 8,
  preflightSlowStreak: 5,
  preflightSlowCooldownMs: 60_000,
  probeTimeoutMs: 30_000,
  probeMaxProviders: 4,
  probeResultCap: 200,
  placementWatchWindowMs: 3_600_000,
  placementWatchCap: 200,
  unknownTagCap: 50,
  unknownTagMinCount: 3,
  effectMinSample: 300,
  effectMinConversations: 30,
  effectDesignEffect: 4,
  effectRetentionDays: 180,
  geneImportMaxGenes: 50,
  geneImportMaxBytes: 524_288,
  /* ---- iteration 3 (spec P3-11): own names, never the gene / memory import limits ---- */
  guidanceCap: 100,
  guidanceImportMaxItems: 50,
  guidanceImportMaxBytes: 524_288,
  /* ---- capability awareness round 2 (spec CA2 appendix H): task intake ---- */
  taskHeadChars: 1600,
  taskTailChars: 800,
  intakeOutputTokens: 160,
  intakeMaxPerConversation: 6,
  intakeMaxInFlight: 16,
  intakeSlowStreak: 3,
  intakeCooldownMs: 60_000,
  intakeLateMaxMs: 12_000,
  intakeMaxPerKeyPerMinute: 6,
} as const;

/** Capability awareness (spec CA appendix D): fixed properties, never tunable at runtime. */
export const CAPABILITY_LIMITS = {
  lexiconTextMax: 600,
  availabilityCacheMs: 5000,
  availabilityCacheCap: 500,
  maxCardsCeiling: 3,
  needMaxPerReview: 2,
  needLineMaxChars: 80,
  asyncStickyTurns: 12,
  passRefreshMax: 3,
  gapScanChars: 600,
  gapCooldownMs: 600_000,
  adoptionWindowMs: 1_800_000,
  guideMaxBytes: 6144,
  passMaxLength: 400,
  passSkewSec: 5,
  unclassifiedToolCap: 50,
  toolNameMax: 64,
  toolNamesMax: 64,
  cardMaxChars: 1100,
  continueMaxChars: 360,
  pointerMaxChars: 300,
  /* ---- round 2 (spec CA2 appendix H) ---- */
  useNoteMaxUnits: 240,
  mediaTraceScanBytes: 8192,
  taskMinChars: 8,
  taskMinCjkChars: 4,
  ledgerEagerTurns: 3,
  ledgerSpacingTurns: 3,
  ledgerSpanTurns: 12,
  ledgerReminderMax: 5,
  reminderMaxChars: 1400,
  dryRunAskFastPerMinute: 10,
  dryRunAskFastTextMax: 4000,
  /* ---- round 3 (spec CG 4.5): capability call closure ---- */
  /** Hard render-time ceiling of the arrival menu; over it the block deletes ids, never cuts text. */
  menuMaxChars: 320,
  /** Ceiling of `capability.menu.maxIds`: an administrator may only lower it (spec CG L-CG-2). */
  menuMaxIdsCeiling: 3,
  /** How much of one tool result the media-code extractor reads (it is not the 160-char preview). */
  failureScanChars: 2000,
  escalateMaxChars: 900,
  escalatePerTaskMax: 1,
  waitPerTaskMax: 3,
  waitMuteTurns: 2,
  /**
   * `retry` lines per task (spec CG 4.7). A retry is not muted — the failure proved nothing was
   * sent — but it is not unbounded either: one free retry, and a second only after another
   * provably-not-sent failure.
   */
  retryPerTaskMax: 2,
  terminalMaxChars: 300,
} as const;

export const GENE_LIMITS = {
  nameMin: 3,
  nameMax: 60,
  purposeMax: 100,
  triggerMax: 100,
  knowledgeBodyMax: 2000,
  skillBodyMax: 4000,
  tagsMax: 8,
  tagMax: 24,
  whyMax: 200,
} as const;

export const GUIDANCE_LIMITS = {
  titleMax: 120,
  bodyMax: 800,
  tagsMax: 8,
  tagMax: 24,
  modelsMax: 50,
  modelMax: 200,
} as const;

export const MEMORY_LIMITS = {
  titleMax: 80,
  summaryMax: 160,
  bodyMax: 4000,
  tagsMax: 8,
  tagMax: 24,
} as const;

/** Retrieval weights (spec 5.8.3): constants, deliberately not tunable at runtime. */
export const GENE_SCORE = {
  cosine: 0.55,
  lexical: 0.3,
  tag: 0.1,
  prior: 0.05,
  pinnedBonus: 0.15,
  keyScopeBonus: 0.05,
  minScore: 0.18,
  relativeFloor: 0.6,
} as const;

/** Header names of the client-facing contract. */
export const AGENT_HEADER = 'x-aragon-agent';
export const AGENT_CONVERSATION_HEADER = 'x-aragon-conversation';
/** `x-aragon-capabilities: off` switches only capability awareness off for one request. */
export const AGENT_CAPABILITY_HEADER = 'x-aragon-capabilities';

/**
 * `x-aragon-graph: off` switches workflows off for one request; a slug list only promotes
 * (spec GW §6.5). `off` is judged first, always, so the two rules can never drift.
 */
export const AGENT_GRAPH_HEADER = 'x-aragon-graph';

/**
 * Tags a client wraps around boilerplate inside user messages; the whole block, content
 * included, is dropped. The list comes from the clients' public formats, not from captured
 * traffic (see the unknown-tag counter for how to extend it with real data).
 */
export const CLIENT_ENVELOPE_TAGS: readonly string[] = [
  'system-reminder',
  'user-prompt-submit-hook',
  'environment_details',
  'ide_opened_file',
  'ide_selection',
  'ide_diagnostics',
  'command-message',
  'command-name',
  'local-command-stdout',
  'environment_context',
  'user_instructions',
  'custom_instructions',
  'attached_files',
  'additional_data',
  'open_files',
  'system_info',
  'project_layout',
  'git_status',
  'available_skills',
] as const;

/**
 * Tags a client wraps around what the user actually typed: only the markers are removed and
 * the content is kept, otherwise retrieval and `#remember` would see an empty message.
 */
export const CLIENT_UNWRAP_TAGS: readonly string[] = [
  'user_query',
  'task',
  'feedback',
  'user_message',
] as const;

/**
 * Platform skill library (spec SK 7.7): fixed properties, never tunable at runtime.
 * The `skill` prefix is deliberate - `importMaxBytes`, `geneImport*` and `guidanceImport*`
 * already belong to other features and are never reused (spec P2-15).
 */
export const SKILL_LIMITS = {
  /** Largest accepted `SKILL.md` upload (bytes). */
  uploadBytesMax: 65536,
  /** Body ceiling of one skill, also enforced by a table CHECK. */
  bodyMaxChars: 20000,
  descriptionMax: 300,
  whenMax: 300,
  nameMax: 80,
  slugMin: 2,
  slugMax: 64,
  licenseMax: 80,
  tagsMax: 8,
  tagMax: 24,
  modelsMax: 50,
  filesMax: 8,
  fileBytesMax: 32768,
  filesBytesTotalMax: 131072,
  perUserCap: 100,
  platformCap: 300,
  archivedCap: 30,
  platformArchivedCap: 90,
  pinnedMax: 3,
  revisionKeep: 10,
  /** `skill_events` retention: the same 180 days `skill_usage_daily` uses. */
  eventRetentionDays: 180,
  /** Import: fetched body cap, and how much of it the fast model sees. */
  importFetchBytesMax: 262144,
  importSourceCharsMax: 24000,
  importPerUserPerDay: 20,
  importInFlightPerUser: 2,
  importCooldownMs: 600000,
  importFailStreak: 3,
  importBodyTimeoutMs: 20000,
  importHeaderTimeoutMs: 12000,
  importMaxRedirects: 2,
  importCompileTokens: 1200,
  importCompileTimeoutMs: 20000,
  importErrorMax: 300,
  importPackBytesMax: 524288,
  importPackItemsMax: 50,
  shareTtlDaysMax: 30,
  shareMaxUsesMax: 1000,
  usageRetentionDays: 180,
  /** The compact card ceiling; over it the card is dropped, never cut (SK-INV-6). */
  compactCardUnits: 320,
  dryRunSentencesMax: 4000,
  /* ---- efficacy round (spec E §4) ------------------------------------------------ */
  /**
   * How long after a card was delivered a later action still counts as a consequence of it.
   * Deliberately its own constant, not `CAPABILITY_LIMITS.adoptionWindowMs`: the two features
   * may tune their thresholds independently even though both are 30 minutes today.
   */
  outcomeWindowMs: 1_800_000,
  /** Retention of one attribution trace: 144x the window, so a missed beat is recoverable. */
  fetchTraceDays: 3,
  /** Verdicts one actor may leave on one skill per UTC day; the 4th answers 409. */
  feedbackPerDayPerActor: 3,
  /**
   * `misleading` verdicts before the automatic flag may fire. Much higher than the gene-side
   * `MISLEADING_ARCHIVE_THRESHOLD` (2) on purpose: a gene is one person's private note on
   * probation, a skill is shared with everybody and the flag sticks (spec E §4.2.3).
   */
  misleadingFlagAt: 5,
  /** …and `misleading_count` must also exceed `helped_count * this`. */
  misleadingFlagRatio: 2,
  /** Rows of the per-skill efficacy table: what one page can read, not what a library holds. */
  efficacySkillRowsMax: 200,
} as const;

/**
 * The egress plan the web importer uses (spec SK 5.9.1). It is the same shape as the
 * `direct` branch of `resolveEgressPlan()`, because a URL a member pasted has no upstream
 * owner to resolve a pool for: imports leave from the server's own address (L-SK-8).
 */
export const SKILL_DIRECT_PLAN: EgressPlan = {
  mode: 'direct',
  allowDirectFallback: true,
  summary: { nodes: 0, excluded: {} },
  attemptAt: () => ({ kind: 'direct' }),
};
