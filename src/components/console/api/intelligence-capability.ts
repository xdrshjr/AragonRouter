import {
  CAPABILITY_IDS,
  CAPABILITY_SOURCES,
  CAPABILITY_WARNINGS,
  DRY_RUN_MODES,
  EXECUTOR_CLASSES,
  READINESS_STATES,
  USER_TIERS,
  type CapabilityDryRunRequest,
  type CapabilityDryRunResult,
  type CapabilityId,
  type CapabilitySnapshot,
  type CapabilityWindow,
  type CoverageRow,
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
import { readCount } from './shapes';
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
  };
}

export async function fetchCapabilitySnapshot(
  days: CapabilityWindow,
  signal?: AbortSignal,
): Promise<CapabilitySnapshot> {
  const payload = await adminRequest(`${BASE}?days=${days}`, { signal });
  return normalizeCapabilitySnapshot(readData(payload, 'capability snapshot'));
}

/** Read-only: no model call, no real credential, nothing stored on the server. */
export async function runCapabilityDryRun(
  body: CapabilityDryRunRequest,
  signal?: AbortSignal,
): Promise<CapabilityDryRunResult> {
  const payload = await adminRequest(`${BASE}/dry-run`, { method: 'POST', body, signal });
  return normalizeCapabilityDryRun(readData(payload, 'capability dry run'));
}
