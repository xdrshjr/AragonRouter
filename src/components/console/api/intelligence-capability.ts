import {
  CAPABILITY_IDS,
  CAPABILITY_SOURCES,
  CAPABILITY_WARNINGS,
  CHAIN_STEP_IDS,
  CHAIN_STEP_STATES,
  DRY_RUN_MODES,
  EXECUTOR_CLASSES,
  INTAKE_KINDS,
  READINESS_STATES,
  USER_TIERS,
  type CapabilityDryRunRequest,
  type CapabilityDryRunResult,
  type CapabilityId,
  type CapabilitySnapshot,
  type CapabilityWindow,
  type ChainStep,
  type CoverageRow,
  type DryRunIntake,
  type IntakeStats,
} from '@/components/console/intelligence/capability/capability-types';
import {
  bool,
  normalizeCapabilitySettings,
  num,
  oneOf,
  readData,
  rec,
  text,
} from './intelligence-shapes';
import { readCount, readOptionalCount } from './shapes';
import { adminRequest } from './transport';

/**
 * The client of the "Capability awareness" tab (`/api/admin/agent/capability/**`, spec CA 7.4).
 * The settings themselves are written through `patchAgentConfig`; only the read model and the
 * dry run live here. Every answer is read defensively: an unknown value becomes a safe default
 * so one odd field blanks one cell, not the tab.
 */

const BASE = '/agent/capability';

function knownIds(value: unknown): CapabilityId[] {
  const list = Array.isArray(value) ? value : [];
  return CAPABILITY_IDS.filter((id) => list.includes(id));
}

function countsBy<K extends string>(raw: unknown, keys: readonly K[]): Record<K, number> {
  const r = rec(raw);
  return Object.fromEntries(keys.map((key) => [key, readCount(r[key])])) as Record<K, number>;
}

function normalizeCoverageRow(raw: unknown): CoverageRow | null {
  const r = rec(raw);
  const id = CAPABILITY_IDS.find((entry) => entry === r.id);
  if (id === undefined) return null;
  const grants = rec(r.tierGrants);
  return {
    id,
    readiness: oneOf(r.readiness, READINESS_STATES, 'off'),
    tierGrants: Object.fromEntries(
      USER_TIERS.map((tier) => [tier, bool(grants[tier], false)]),
    ) as CoverageRow['tierGrants'],
    hintEligible: bool(r.hintEligible, false),
    hints: readCount(r.hints),
    followed: readCount(r.followed),
    unmet: readCount(r.unmet),
  };
}

function normalizeUnclassified(raw: unknown): CapabilitySnapshot['executors']['unclassified'] {
  const rows = Array.isArray(raw) ? raw : [];
  return rows.flatMap((entry) => {
    const row = rec(entry);
    const name = text(row.name).trim();
    return name.length > 0 ? [{ name, count: readCount(row.count) }] : [];
  });
}

/** The triage block of the snapshot; a server that predates it reads as an empty window. */
export function normalizeIntakeStats(raw: unknown): IntakeStats {
  const r = rec(raw);
  return {
    asked: readCount(r.asked),
    hit: readCount(r.hit),
    none: readCount(r.none),
    timeout: readCount(r.timeout),
    late: readCount(r.late),
    unparsed: readCount(r.unparsed),
    noteRejected: readCount(r.noteRejected),
    p50WaitMs: readOptionalCount(r.p50WaitMs),
    p95WaitMs: readOptionalCount(r.p95WaitMs),
  };
}

/** `GET /capability`: coverage, adoption and warnings, with a safe value for every field. */
export function normalizeCapabilitySnapshot(raw: unknown): CapabilitySnapshot {
  const r = rec(raw);
  const executors = rec(r.executors);
  const warnings = Array.isArray(r.warnings) ? r.warnings : [];
  return {
    settings: normalizeCapabilitySettings(r.settings),
    detectedOrigin: text(r.detectedOrigin).length > 0 ? text(r.detectedOrigin) : null,
    days: num(r.days, 7) === 30 ? 30 : 7,
    coverage: (Array.isArray(r.coverage) ? r.coverage : []).flatMap((entry) => {
      const row = normalizeCoverageRow(entry);
      return row === null ? [] : [row];
    }),
    bySource: countsBy(r.bySource, CAPABILITY_SOURCES),
    executors: {
      counts: countsBy(executors.counts, EXECUTOR_CLASSES),
      unclassified: normalizeUnclassified(executors.unclassified),
    },
    counters: countsBy(r.counters, ['noExecutor', 'noOrigin', 'needInvalid', 'passFailed']),
    warnings: CAPABILITY_WARNINGS.filter((warning) => warnings.includes(warning)),
    intake: normalizeIntakeStats(r.intake),
  };
}

/**
 * The gate chain, keeping the server's order. A step whose id this console does not know is
 * dropped (there is no sentence for it); an unknown state reads as "not applicable" and an
 * unknown code is kept, because the copy table falls back to a generic line for it.
 */
export function normalizeChain(raw: unknown): ChainStep[] {
  const rows = Array.isArray(raw) ? raw : [];
  return rows.flatMap((entry) => {
    const row = rec(entry);
    const id = CHAIN_STEP_IDS.find((candidate) => candidate === row.id);
    if (id === undefined) return [];
    const state = oneOf(row.state, CHAIN_STEP_STATES, 'not_applicable');
    return [{ id, state, code: text(row.code) }];
  });
}

/** The `intake` key of a dry run: present only when the real fast model was asked. */
function intakeOf(raw: unknown): { intake?: DryRunIntake } {
  const r = rec(raw);
  if (typeof r.kind !== 'string') return {};
  return {
    intake: {
      kind: oneOf(r.kind, INTAKE_KINDS, 'failed'),
      needs: knownIds(r.needs),
      note: typeof r.note === 'string' && r.note.length > 0 ? r.note : null,
      noteRejected: bool(r.noteRejected, false),
      latencyMs: readCount(r.latencyMs),
      envelope: typeof r.envelope === 'string' && r.envelope.length > 0 ? r.envelope : null,
    },
  };
}

/** `POST /capability/dry-run`: what the router would add for one sentence. */
export function normalizeCapabilityDryRun(raw: unknown): CapabilityDryRunResult {
  const r = rec(raw);
  const hits = Array.isArray(r.hits) ? r.hits : [];
  const reasons = Array.isArray(r.reasons) ? r.reasons : [];
  return {
    hits: hits.flatMap((entry) => {
      const hit = rec(entry);
      const id = CAPABILITY_IDS.find((candidate) => candidate === hit.id);
      return id === undefined ? [] : [{ id, rule: text(hit.rule) }];
    }),
    executor: oneOf(r.executor, EXECUTOR_CLASSES, 'none'),
    usable: knownIds(r.usable),
    unmet: knownIds(r.unmet),
    mode: oneOf(r.mode, DRY_RUN_MODES, 'none'),
    envelope: typeof r.envelope === 'string' && r.envelope.length > 0 ? r.envelope : null,
    units: readCount(r.units),
    reasons: reasons.filter((reason): reason is string => typeof reason === 'string'),
    chain: normalizeChain(r.chain),
    menu: menuOf(r.menu),
    ...intakeOf(r.intake),
  };
}

/** The arrival-menu decision of a dry run; a body from an older build reads as "not shown". */
function menuOf(raw: unknown): CapabilityDryRunResult['menu'] {
  const r = rec(raw);
  return {
    wouldShow: bool(r.wouldShow, false),
    reason: typeof r.reason === 'string' && r.reason.length > 0 ? r.reason : null,
    ids: knownIds(r.ids),
  };
}

export async function fetchCapabilitySnapshot(
  days: CapabilityWindow,
  signal?: AbortSignal,
): Promise<CapabilitySnapshot> {
  const payload = await adminRequest(`${BASE}?days=${days}`, { signal });
  return normalizeCapabilitySnapshot(readData(payload, 'capability snapshot'));
}

/**
 * Read-only on the server: no real credential, nothing stored. It calls no model either,
 * unless the body carries `askFast`, which spends one fast-model call.
 */
export async function runCapabilityDryRun(
  body: CapabilityDryRunRequest,
  signal?: AbortSignal,
): Promise<CapabilityDryRunResult> {
  const payload = await adminRequest(`${BASE}/dry-run`, { method: 'POST', body, signal });
  return normalizeCapabilityDryRun(readData(payload, 'capability dry run'));
}

/** The gates between a request and a hint for one model and tier (a dry run's `chain`). */
export async function runCapabilityChain(
  body: CapabilityDryRunRequest,
  signal?: AbortSignal,
): Promise<ChainStep[]> {
  return (await runCapabilityDryRun(body, signal)).chain;
}
