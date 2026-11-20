import { execute, queryAll } from '@/lib/db';
import { AGENT_LIMITS } from '@/lib/agent/limits';
import { EMPTY_ARM, type ArmTotals } from '@/lib/agent/effect/stats';
import { utcDay } from '@/lib/agent/usage';

export type EffectArm = 'treated' | 'holdout';

/** One summed observation to add into `agent_effect_daily`; it carries no user or content. */
export interface EffectDelta {
  day: string;
  modelIdLower: string;
  arm: EffectArm;
  requests: number;
  conversations: number;
  toolResults: number;
  toolErrors: number;
  repeatCalls: number;
}

const UPSERT_SQL = `INSERT INTO agent_effect_daily
     (day, model_id_lower, arm, requests, conversations, tool_results, tool_errors, repeat_calls)
   VALUES (?, ?, ?, ?, ?, ?, ?, ?)
   ON CONFLICT (day, model_id_lower, arm) DO UPDATE SET
     requests = requests + excluded.requests,
     conversations = conversations + excluded.conversations,
     tool_results = tool_results + excluded.tool_results,
     tool_errors = tool_errors + excluded.tool_errors,
     repeat_calls = repeat_calls + excluded.repeat_calls`;

export function upsertEffect(delta: EffectDelta): void {
  execute(UPSERT_SQL, [
    delta.day,
    delta.modelIdLower,
    delta.arm,
    delta.requests,
    delta.conversations,
    delta.toolResults,
    delta.toolErrors,
    delta.repeatCalls,
  ]);
}

/** Sum a batch in memory by (day, model, arm) so one flush issues one UPSERT per group. */
export function sumEffectDeltas(deltas: readonly EffectDelta[]): EffectDelta[] {
  const groups = new Map<string, EffectDelta>();
  for (const delta of deltas) {
    const key = `${delta.day}|${delta.modelIdLower}|${delta.arm}`;
    const group = groups.get(key);
    if (!group) {
      groups.set(key, { ...delta });
      continue;
    }
    group.requests += delta.requests;
    group.conversations += delta.conversations;
    group.toolResults += delta.toolResults;
    group.toolErrors += delta.toolErrors;
    group.repeatCalls += delta.repeatCalls;
  }
  return [...groups.values()];
}

interface ArmRow {
  arm: EffectArm;
  requests: number | null;
  conversations: number | null;
  tool_results: number | null;
  tool_errors: number | null;
  repeat_calls: number | null;
}

function totalsOf(row: ArmRow | undefined): ArmTotals {
  if (!row) return { ...EMPTY_ARM };
  return {
    requests: Number(row.requests ?? 0),
    conversations: Number(row.conversations ?? 0),
    toolResults: Number(row.tool_results ?? 0),
    toolErrors: Number(row.tool_errors ?? 0),
    repeatCalls: Number(row.repeat_calls ?? 0),
  };
}

/** Both arms over the last `days` UTC days, optionally for one model (any letter case). */
export function loadArmTotals(
  days: number,
  modelId: string | null,
  now: number = Date.now(),
): { treated: ArmTotals; holdout: ArmTotals } {
  const from = utcDay(now - (days - 1) * 86_400_000);
  const scope = modelId ? 'AND model_id_lower = ?' : '';
  const params = modelId ? [from, modelId.toLowerCase()] : [from];
  const rows = queryAll<ArmRow>(
    `SELECT arm, SUM(requests) AS requests, SUM(conversations) AS conversations,
            SUM(tool_results) AS tool_results, SUM(tool_errors) AS tool_errors,
            SUM(repeat_calls) AS repeat_calls
       FROM agent_effect_daily WHERE day >= ? ${scope} GROUP BY arm`,
    params,
  );
  return {
    treated: totalsOf(rows.find((row) => row.arm === 'treated')),
    holdout: totalsOf(rows.find((row) => row.arm === 'holdout')),
  };
}

/** Rows older than the retention window; nothing here refers to a user. */
export function purgeEffect(
  retentionDays: number = AGENT_LIMITS.effectRetentionDays,
  now: number = Date.now(),
): number {
  return execute('DELETE FROM agent_effect_daily WHERE day < ?', [
    utcDay(now - retentionDays * 86_400_000),
  ]).changes;
}
