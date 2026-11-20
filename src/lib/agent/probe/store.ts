import { readSetting, writeSetting } from '@/lib/settings';
import { AGENT_LIMITS } from '@/lib/agent/limits';
import type { ProbeReport } from '@/lib/agent/probe/run';

export const PROBE_SETTING_KEY = 'agent_probe_results';

function isReport(value: unknown): value is ProbeReport {
  if (typeof value !== 'object' || value === null) return false;
  const record = value as Record<string, unknown>;
  return (
    typeof record.modelId === 'string' &&
    typeof record.at === 'number' &&
    Array.isArray(record.targets)
  );
}

/** Newest first; a damaged value reads as "nothing probed yet". */
export function listProbeReports(): ProbeReport[] {
  const raw = readSetting(PROBE_SETTING_KEY);
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    const list = Array.isArray(parsed) ? parsed.filter(isReport) : [];
    return list.sort((a, b) => b.at - a.at);
  } catch {
    return [];
  }
}

/** Keep the latest report per model and at most `probeResultCap` reports, dropping the oldest. */
export function saveProbeReport(report: ProbeReport): void {
  const key = report.modelId.toLowerCase();
  const others = listProbeReports().filter((item) => item.modelId.toLowerCase() !== key);
  const kept = [report, ...others].slice(0, AGENT_LIMITS.probeResultCap);
  writeSetting(PROBE_SETTING_KEY, JSON.stringify(kept));
}
