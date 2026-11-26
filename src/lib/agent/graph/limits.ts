/**
 * Structural constants of the graph workflow layer (spec GW §2.5.1, §5).
 *
 * The `GRAPH_` prefix is deliberate: `AGENT_LIMITS`, `CAPABILITY_LIMITS`, `SKILL_LIMITS`,
 * `GENE_LIMITS` and `GUIDANCE_LIMITS` all own their own names, and reusing one of their
 * keys for a different feature is exactly how two features silently share a threshold.
 */
export const GRAPH_LIMITS = {
  /* ---- definition shape ---- */
  nodesMin: 3,
  nodesMax: 32,
  edgesMax: 64,
  variablesMax: 8,
  nodeTitleMax: 80,
  purposeMax: 400,
  /** The stored ceiling of one node body; only its head is ever injected (see below). */
  instructionMax: 1200,
  doneWhenMax: 400,
  edgeLabelMax: 40,
  variableNameMax: 40,
  variableValueMax: 200,
  budgetUnitsMin: 60,
  budgetUnitsMax: 2400,
  maxVisitsMin: 1,
  maxVisitsMax: 5,
  timeoutTurnsMin: 1,
  timeoutTurnsMax: 10,
  definitionBytesMax: 262144,
  importBytesMax: 131072,

  /* ---- injection budget (units: ASCII 1, non-ASCII 2 - see limits.ts NON_ASCII_UNITS) ----
   * The numbers are reverse-engineered from the worst case (pure Chinese), not guessed:
   * a node header plus workflow/goal/do/done-when/then lines costs about 780 units, and
   * `instruction` may contribute at most 1200 more (600 Chinese characters).
   */
  graphUnits: 1600,
  /** Below this the envelope switches to the compact form (`goal` + `done-when` only). */
  compactBelowUnits: 520,
  /** What the compact form may spend; below it nothing is placed at all. */
  compactUnits: 320,
  /** Only this head of `instruction` can ever ride along; the rest is storage. */
  instructionChars: 600,
  /** A truncated node with less than this much body is not worth an envelope segment. */
  instructionMinUnits: 40,
  thenMax: 3,

  /* ---- ranking and triggering ---- */
  triggerTopK: 3,
  triggerImmediateScore: 55,
  triggerTimeoutMs: 2000,
  inspectorTimeoutMs: 2000,
  plannerTimeoutMs: 8000,
  triggerValuesMax: 20,
  triggerValueMax: 120,
  triggerWeightMin: 1,
  triggerWeightMax: 100,
  promotedSlugsMax: 3,
  judgeBudgetPerTurn: 1,

  /* ---- runs ---- */
  maxTurnsPerRun: 40,
  /** How long a parked "next node" handoff survives before it is judged stale. */
  pendingTtlMs: 600000,
  pendingCap: 2000,

  /* ---- library and retention ---- */
  perUserCap: 50,
  platformCap: 200,
  archivedCap: 20,
  revisionKeep: 20,
  eventRetentionDays: 180,
  usageRetentionDays: 180,
  planJobRetentionDays: 30,
  planPerUserPerDay: 20,
  planInFlightPerUser: 2,
  planIntentMax: 2000,
  planErrorMax: 300,
  slugMin: 2,
  slugMax: 64,
  nameMax: 80,
  descriptionMax: 400,
  tagsMax: 8,
  tagMax: 24,
  modelsMax: 50,
  /** `graph_runs` read pages: what one console page shows. */
  runRowsMax: 100,
} as const;
