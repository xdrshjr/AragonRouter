import type { BadgeTone } from '@/components/ui/Badge';
import type { MessageKey } from '@/i18n/types';
import type {
  ModelRow,
  Placement,
  ProbeRecommendation,
  ProbeReport,
  ProbeVerdict,
} from '@/components/console/intelligence/intelligence-types';

/** The most models one "check all" run goes through. */
export const BATCH_PROBE_LIMIT = 20;

export const VERDICT_TONES: Readonly<Record<ProbeVerdict, BadgeTone>> = {
  accepted: 'success',
  rejected: 'danger',
  inconclusive: 'neutral',
};

export const VERDICT_KEYS: Readonly<Record<ProbeVerdict, MessageKey>> = {
  accepted: 'intelligence.probe.verdictAccepted',
  rejected: 'intelligence.probe.verdictRejected',
  inconclusive: 'intelligence.probe.verdictInconclusive',
};

type RecommendationName = 'tail' | 'system' | 'none' | 'unknown';

export const RECOMMENDATION_KEYS: Readonly<Record<RecommendationName, MessageKey>> = {
  tail: 'intelligence.probe.recTail',
  system: 'intelligence.probe.recSystem',
  none: 'intelligence.probe.recNone',
  unknown: 'intelligence.probe.recUnknown',
};

export function recommendationKey(value: ProbeRecommendation): MessageKey {
  return RECOMMENDATION_KEYS[value ?? 'unknown'];
}

/** Only a concrete placement can be applied; `none` and "unknown" are advice, not a setting. */
export function applicablePlacement(value: ProbeRecommendation): Placement | null {
  return value === 'tail' || value === 'system' ? value : null;
}

/** True when any probed upstream refused the default (tail) shape. */
export function hasRefusal(report: ProbeReport | undefined): boolean {
  if (!report) return false;
  return report.targets.some((target) => target.shapes.tail_after_tool.verdict === 'rejected');
}

/** Lower-cased model id -> latest report. */
export function reportsByModel(reports: readonly ProbeReport[]): ReadonlyMap<string, ProbeReport> {
  const out = new Map<string, ProbeReport>();
  for (const report of reports) {
    const key = report.modelId.toLowerCase();
    const known = out.get(key);
    if (!known || known.at < report.at) out.set(key, report);
  }
  return out;
}

/** The enabled, non-orphan models a batch run would check, capped. */
export function batchCandidates(
  rows: readonly ModelRow[],
  limit: number = BATCH_PROBE_LIMIT,
): string[] {
  return rows
    .filter((row) => !row.orphan && (row.reflection || row.gene || row.memory))
    .slice(0, limit)
    .map((row) => row.modelId);
}

export interface BatchProgress {
  total: number;
  done: number;
  current: string | null;
}
