import {
  CAPABILITY_IDS,
  DEFAULT_CAPABILITY_SETTINGS,
  type CapabilityDryRunResult,
  type IntakeStats,
  type CapabilitySettings,
  type CapabilitySnapshot,
  type CoverageRow,
} from '@/components/console/intelligence/capability/capability-types';

/** A settings object with a fresh array, so a test can change it without touching the default. */
export function settingsFixture(patch: Partial<CapabilitySettings> = {}): CapabilitySettings {
  return {
    ...DEFAULT_CAPABILITY_SETTINGS,
    sources: { ...DEFAULT_CAPABILITY_SETTINGS.sources },
    intake: { ...DEFAULT_CAPABILITY_SETTINGS.intake },
    pass: { ...DEFAULT_CAPABILITY_SETTINGS.pass },
    exclude: [],
    ...patch,
  };
}

export function rowFixture(patch: Partial<CoverageRow> = {}): CoverageRow {
  return {
    id: 'ai_image',
    readiness: 'ready',
    tierGrants: { basic: true, standard: true, premium: true },
    hintEligible: true,
    hints: 0,
    followed: 0,
    unmet: 0,
    ...patch,
  };
}

/** A triage window with nothing in it (no wait on record). */
export function intakeFixture(patch: Partial<IntakeStats> = {}): IntakeStats {
  return {
    asked: 0,
    hit: 0,
    none: 0,
    timeout: 0,
    late: 0,
    unparsed: 0,
    noteRejected: 0,
    p50WaitMs: null,
    p95WaitMs: null,
    ...patch,
  };
}

/** Six ready rows, one per capability, with no traffic. */
export function snapshotFixture(patch: Partial<CapabilitySnapshot> = {}): CapabilitySnapshot {
  return {
    settings: settingsFixture(),
    detectedOrigin: 'https://router.example.com',
    days: 7,
    coverage: CAPABILITY_IDS.map((id) => rowFixture({ id })),
    bySource: { lexicon: 0, reflection: 0, gap: 0, sticky: 0, intake: 0, menu: 0 },
    executors: { counts: { shell: 0, script: 0, get_only: 0, none: 0 }, unclassified: [] },
    counters: { noExecutor: 0, noOrigin: 0, needInvalid: 0, passFailed: 0 },
    warnings: [],
    intake: intakeFixture(),
    ...patch,
  };
}

export function dryRunFixture(patch: Partial<CapabilityDryRunResult> = {}): CapabilityDryRunResult {
  return {
    hits: [{ id: 'ai_image', rule: 'en.image.make' }],
    executor: 'shell',
    usable: ['ai_image'],
    unmet: [],
    mode: 'card',
    envelope: '<aragon_capabilities v="cap-v1" mode="card">\nimage generation\n</aragon_capabilities>',
    units: 412,
    reasons: [],
    chain: [],
    menu: { wouldShow: false, reason: null, ids: [] },
    ...patch,
  };
}
