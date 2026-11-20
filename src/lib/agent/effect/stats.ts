import { AGENT_LIMITS } from '@/lib/agent/limits';

export interface ArmTotals {
  requests: number;
  conversations: number;
  toolResults: number;
  toolErrors: number;
  repeatCalls: number;
}

export type EffectVerdict = 'insufficient' | 'better' | 'worse' | 'no_difference';

export interface RateComparison {
  treated: number | null;
  holdout: number | null;
  /** Holdout minus treated: positive means reflection lowered the rate. */
  diff: number | null;
  low: number | null;
  high: number | null;
}

export interface EffectComparison {
  treated: ArmTotals;
  holdout: ArmTotals;
  errorRate: RateComparison;
  repeatRate: RateComparison;
  verdict: EffectVerdict;
}

export interface EffectGate {
  minResults: number;
  minConversations: number;
  designEffect: number;
}

const Z_95 = 1.96;

export const EMPTY_ARM: ArmTotals = {
  requests: 0,
  conversations: 0,
  toolResults: 0,
  toolErrors: 0,
  repeatCalls: 0,
};

const NO_RATE: RateComparison = { treated: null, holdout: null, diff: null, low: null, high: null };

function defaultGate(): EffectGate {
  return {
    minResults: AGENT_LIMITS.effectMinSample,
    minConversations: AGENT_LIMITS.effectMinConversations,
    designEffect: AGENT_LIMITS.effectDesignEffect,
  };
}

interface Proportion {
  hits: number;
  total: number;
}

/**
 * Difference of two proportions with a deliberately conservative interval: the standard error
 * is inflated by the design effect because results of one conversation are correlated, so
 * treating each as independent would report noise as a finding.
 */
function compareRates(treated: Proportion, holdout: Proportion, designEffect: number): RateComparison {
  if (treated.total <= 0 || holdout.total <= 0) return NO_RATE;
  const p1 = treated.hits / treated.total;
  const p2 = holdout.hits / holdout.total;
  const variance = (p1 * (1 - p1)) / treated.total + (p2 * (1 - p2)) / holdout.total;
  const half = Z_95 * Math.sqrt(designEffect * variance);
  const diff = p2 - p1;
  return { treated: p1, holdout: p2, diff, low: diff - half, high: diff + half };
}

function isEnough(arm: ArmTotals, gate: EffectGate): boolean {
  return arm.toolResults >= gate.minResults && arm.conversations >= gate.minConversations;
}

function verdictOf(errorRate: RateComparison, enough: boolean): EffectVerdict {
  if (!enough || errorRate.low === null || errorRate.high === null) return 'insufficient';
  if (errorRate.low > 0) return 'better';
  if (errorRate.high < 0) return 'worse';
  return 'no_difference';
}

/** The tool failure rate decides; the repeat rate is shown but never judged (no cherry-picking). */
export function compareArms(
  treated: ArmTotals,
  holdout: ArmTotals,
  gate: EffectGate = defaultGate(),
): EffectComparison {
  const errorRate = compareRates(
    { hits: treated.toolErrors, total: treated.toolResults },
    { hits: holdout.toolErrors, total: holdout.toolResults },
    gate.designEffect,
  );
  const repeatRate = compareRates(
    { hits: treated.repeatCalls, total: treated.requests },
    { hits: holdout.repeatCalls, total: holdout.requests },
    gate.designEffect,
  );
  const enough = isEnough(treated, gate) && isEnough(holdout, gate);
  return { treated, holdout, errorRate, repeatRate, verdict: verdictOf(errorRate, enough) };
}

/** Fast-model tokens spent per tool failure avoided; only when reflection was shown to help. */
export function tokensPerAvoidedFailure(comparison: EffectComparison, fastTokens: number): number | null {
  const { diff } = comparison.errorRate;
  if (comparison.verdict !== 'better' || diff === null || diff <= 0) return null;
  const avoided = diff * comparison.treated.toolResults;
  return avoided > 0 ? Math.round(fastTokens / avoided) : null;
}
