import { execute, queryAll } from '@/lib/db';
import { CAPABILITY_SOURCES, type CapabilitySource } from '@/lib/agent/capability/types';
import { CAPABILITY_IDS, isCapabilityId, type CapabilityId } from '@/lib/media/types';

/**
 * Daily aggregate of capability awareness (spec CA 5.12, 8.2): how often a capability was
 * offered, how often the Agent really called it afterwards, and how often it was wanted but
 * not usable. There is no user column on purpose: this is a count, not a behaviour log.
 */
export interface DailyIncrement {
  day: string;
  capability: string;
  source: string;
  hints: number;
  unmet: number;
}

interface DailyRow {
  day: string;
  capability: string;
  source: string;
  hints: number;
  followed: number;
  unmet: number;
}

function isSource(value: string): value is CapabilitySource {
  return (CAPABILITY_SOURCES as readonly string[]).includes(value);
}

/** Add to a day's counters; unknown capability or source names are ignored, never stored. */
export function upsertCapabilityDaily(delta: DailyIncrement): void {
  if (!isCapabilityId(delta.capability) || !isSource(delta.source)) return;
  execute(
    `INSERT INTO agent_capability_daily (day, capability, source, hints, followed, unmet)
     VALUES (?, ?, ?, ?, 0, ?)
     ON CONFLICT (day, capability, source) DO UPDATE SET
       hints = hints + excluded.hints, unmet = unmet + excluded.unmet`,
    [delta.day, delta.capability, delta.source, delta.hints, delta.unmet],
  );
}

export interface CapabilityTotals {
  id: CapabilityId;
  hints: number;
  followed: number;
  unmet: number;
}

export interface CapabilityStatsWindow {
  byCapability: CapabilityTotals[];
  bySource: Record<CapabilitySource, number>;
}

/** Totals over the days since `sinceDay` (inclusive, `YYYY-MM-DD`), one row per capability. */
export function readCapabilityStats(sinceDay: string): CapabilityStatsWindow {
  const rows = queryAll<DailyRow>(
    'SELECT day, capability, source, hints, followed, unmet FROM agent_capability_daily WHERE day >= ?',
    [sinceDay],
  );
  const totals = new Map<CapabilityId, CapabilityTotals>(
    CAPABILITY_IDS.map((id) => [id, { id, hints: 0, followed: 0, unmet: 0 }]),
  );
  const bySource: Record<CapabilitySource, number> = {
    lexicon: 0,
    reflection: 0,
    gap: 0,
    sticky: 0,
    intake: 0,
    menu: 0,
  };
  for (const row of rows) {
    if (!isCapabilityId(row.capability) || !isSource(row.source)) continue;
    const entry = totals.get(row.capability);
    if (!entry) continue;
    entry.hints += Number(row.hints);
    entry.followed += Number(row.followed);
    entry.unmet += Number(row.unmet);
    // `?? 0`: a row written by a newer build must not turn a known source into `NaN`.
    bySource[row.source] = (bySource[row.source] ?? 0) + Number(row.hints);
  }
  return { byCapability: [...totals.values()], bySource };
}

/** Drop days older than `beforeDay` (exclusive); returns the number of rows removed. */
export function pruneCapabilityDaily(beforeDay: string): number {
  return execute('DELETE FROM agent_capability_daily WHERE day < ?', [beforeDay]).changes;
}
