import { queryOne } from '@/lib/db';
import type { EffectDto } from '@/lib/agent/dto';
import { loadAgentConfig } from '@/lib/agent/config';
import { loadArmTotals } from '@/lib/agent/effect/repository';
import { compareArms, EMPTY_ARM, tokensPerAvoidedFailure } from '@/lib/agent/effect/stats';
import { utcDay } from '@/lib/agent/usage';

/** Fast-model tokens (reviews plus learning) of every user over the window: usage has no model axis. */
function fastTokensSince(days: number, now: number): number {
  const row = queryOne<{ tokens: number | null }>(
    `SELECT COALESCE(SUM(input_tokens + output_tokens), 0) AS tokens
       FROM agent_usage_daily WHERE kind = 'fast' AND day >= ?`,
    [utcDay(now - (days - 1) * 86_400_000)],
  );
  return Number(row?.tokens ?? 0);
}

/** The "does reflection help?" answer; a query failure degrades to an empty comparison. */
export function effectDto(days: number, model: string | null, now: number = Date.now()): EffectDto {
  const holdoutPercent = loadAgentConfig(now).reflection.holdoutPercent;
  try {
    const arms = loadArmTotals(days, model, now);
    const comparison = compareArms(arms.treated, arms.holdout);
    const fastTokens = fastTokensSince(days, now);
    return {
      days,
      model,
      comparison,
      fastTokens,
      // Usage has no model axis: with a model filter the numerator would cover other models.
      tokensPerAvoidedFailure: model ? null : tokensPerAvoidedFailure(comparison, fastTokens),
      holdoutPercent,
      since: now - days * 86_400_000,
    };
  } catch (error) {
    console.error('[agent] effect view failed:', error instanceof Error ? error.message : error);
    return {
      days,
      model,
      comparison: compareArms({ ...EMPTY_ARM }, { ...EMPTY_ARM }),
      fastTokens: 0,
      tokensPerAvoidedFailure: null,
      holdoutPercent,
      since: now - days * 86_400_000,
    };
  }
}
