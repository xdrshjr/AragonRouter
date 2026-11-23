import type { AgentConfig, CapabilityConfig } from '@/lib/agent/config';
import { loadAgentConfig } from '@/lib/agent/config';
import { skipCounters } from '@/lib/agent/counters';
import { resolveFastTarget } from '@/lib/agent/fast/target';
import {
  executorClassCounts,
  unclassifiedTools,
  type ExecutorClass,
} from '@/lib/agent/capability/executors';
import { isInsecureOrigin, isLoopbackOrigin, resolveOrigin } from '@/lib/agent/capability/origin';
import { intakeSummary, type IntakeStats } from '@/lib/agent/capability/intake/stats';
import { readCapabilityStats } from '@/lib/agent/capability/stats';
import type { CapabilitySource } from '@/lib/agent/capability/types';
import { listModelPolicies } from '@/lib/agent/policy-repo';
import { AGENT_LIMITS } from '@/lib/agent/limits';
import { utcDay } from '@/lib/agent/usage';
import { listCapabilityGrants } from '@/lib/media/catalog';
import { computeAllReadiness } from '@/lib/media/readiness';
import { CAPABILITY_IDS, type CapabilityId, type ReadinessState } from '@/lib/media/types';
import type { UserTier } from '@/lib/types';

export type CapabilityWarning =
  | 'origin_http'
  | 'origin_loopback'
  | 'no_fast_model'
  | 'nothing_ready'
  | 'reflection_off_everywhere';

export interface CoverageRow {
  id: CapabilityId;
  readiness: ReadinessState;
  tierGrants: Record<UserTier, boolean>;
  /** Ready (or degraded) and not on the exclude list: a card may be offered for it. */
  hintEligible: boolean;
  hints: number;
  followed: number;
  unmet: number;
}

/** `GET /api/admin/agent/capability` (spec CA 7.4). */
export interface CapabilityAdminSnapshot {
  settings: CapabilityConfig;
  /** The origin inferred from the administrator's own request (`null` when none is valid). */
  detectedOrigin: string | null;
  days: number;
  coverage: CoverageRow[];
  bySource: Record<CapabilitySource, number>;
  executors: { counts: Record<ExecutorClass, number>; unclassified: { name: string; count: number }[] };
  counters: { noExecutor: number; noOrigin: number; needInvalid: number; passFailed: number };
  /** Task triage in the window, from the activity rows (spec CA2 15.4.12). */
  intake: IntakeStats;
  warnings: CapabilityWarning[];
}

const SERVING: ReadonlySet<ReadinessState> = new Set(['ready', 'degraded']);

const COUNTER_REASONS = {
  noExecutor: 'capability_no_executor',
  noOrigin: 'capability_no_origin',
  needInvalid: 'capability_need_invalid',
  passFailed: 'capability_pass_failed',
} as const;

function dayBefore(now: number, days: number): string {
  return utcDay(now - (days - 1) * 86_400_000);
}

function countersOf(): CapabilityAdminSnapshot['counters'] {
  const snapshot = skipCounters().snapshot();
  const read = (reason: string): number => snapshot.find((row) => row.reason === reason)?.count ?? 0;
  return {
    noExecutor: read(COUNTER_REASONS.noExecutor),
    noOrigin: read(COUNTER_REASONS.noOrigin),
    needInvalid: read(COUNTER_REASONS.needInvalid),
    passFailed: read(COUNTER_REASONS.passFailed),
  };
}

function coverageRows(config: AgentConfig, now: number, days: number): CoverageRow[] {
  const readiness = computeAllReadiness(now);
  const grants = listCapabilityGrants();
  const stats = readCapabilityStats(dayBefore(now, days));
  return CAPABILITY_IDS.map((id) => {
    const totals = stats.byCapability.find((entry) => entry.id === id);
    const state = readiness[id].state;
    return {
      id,
      readiness: state,
      tierGrants: grants[id],
      hintEligible: SERVING.has(state) && !config.capability.exclude.includes(id),
      hints: totals?.hints ?? 0,
      followed: totals?.followed ?? 0,
      unmet: totals?.unmet ?? 0,
    };
  });
}

function warningsOf(
  config: AgentConfig,
  context: { origin: string | null; coverage: readonly CoverageRow[] },
): CapabilityWarning[] {
  const warnings: CapabilityWarning[] = [];
  const origin = config.capability.publicOrigin || context.origin;
  if (origin && isInsecureOrigin(origin)) warnings.push('origin_http');
  if (origin && isLoopbackOrigin(origin)) warnings.push('origin_loopback');
  if (!resolveFastTarget(config.fast.target)) warnings.push('no_fast_model');
  if (!context.coverage.some((row) => row.hintEligible)) warnings.push('nothing_ready');
  const reflectionOn =
    config.defaults.reflection || listModelPolicies().some((policy) => policy.reflection);
  if (!reflectionOn) warnings.push('reflection_off_everywhere');
  return warnings;
}

/**
 * Everything the "Capability awareness" tab shows, in one read-only call: the settings, how well
 * the six capabilities are covered, what was offered, followed and left unmet in the window, and
 * what is wrong with the set-up (spec CA 7.4, 9.1).
 */
export function capabilitySnapshot(
  request: Request,
  days = 7,
  now: number = Date.now(),
): CapabilityAdminSnapshot {
  const config = loadAgentConfig(now);
  const windowDays = days === 30 ? 30 : 7;
  const origin = resolveOrigin({ publicOrigin: '', request });
  const coverage = coverageRows(config, now, windowDays);
  const stats = readCapabilityStats(dayBefore(now, windowDays));
  return {
    settings: config.capability,
    detectedOrigin: origin,
    days: windowDays,
    coverage,
    bySource: stats.bySource,
    executors: {
      counts: executorClassCounts(),
      unclassified: unclassifiedTools().list(AGENT_LIMITS.unknownTagMinCount, 10),
    },
    counters: countersOf(),
    intake: intakeSummary(Date.parse(`${dayBefore(now, windowDays)}T00:00:00Z`)),
    warnings: warningsOf(config, { origin, coverage }),
  };
}
