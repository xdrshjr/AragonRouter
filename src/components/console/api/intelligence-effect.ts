import { objectOf } from './airports-shapes';
import { readData, rec } from './intelligence-shapes';
import { adminRequest } from './transport';
import { readCount } from './shapes';

/**
 * `GET /api/admin/agent/effect`: reflection against the control group (spec P2-11). The
 * server keeps its own copy of these shapes in `src/lib/agent/effect`.
 */

export type EffectVerdict = 'insufficient' | 'better' | 'worse' | 'no_difference';
const VERDICTS: readonly EffectVerdict[] = ['insufficient', 'better', 'worse', 'no_difference'];

export interface EffectArm {
  requests: number;
  conversations: number;
  toolResults: number;
  toolErrors: number;
  repeatCalls: number;
}

export interface EffectRate {
  treated: number | null;
  holdout: number | null;
  /** Holdout minus treated: positive means reflection lowered the rate. */
  diff: number | null;
  low: number | null;
  high: number | null;
}

export interface EffectView {
  days: number;
  model: string | null;
  treated: EffectArm;
  holdout: EffectArm;
  errorRate: EffectRate;
  repeatRate: EffectRate;
  verdict: EffectVerdict;
  fastTokens: number;
  tokensPerAvoidedFailure: number | null;
  holdoutPercent: number;
}

function rate(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function readArm(raw: unknown): EffectArm {
  const r = rec(raw);
  return {
    requests: readCount(r.requests),
    conversations: readCount(r.conversations),
    toolResults: readCount(r.toolResults),
    toolErrors: readCount(r.toolErrors),
    repeatCalls: readCount(r.repeatCalls),
  };
}

function readRate(raw: unknown): EffectRate {
  const r = rec(raw);
  return {
    treated: rate(r.treated),
    holdout: rate(r.holdout),
    diff: rate(r.diff),
    low: rate(r.low),
    high: rate(r.high),
  };
}

export function normalizeEffect(raw: unknown): EffectView {
  const r = objectOf(raw, 'agent effect');
  const comparison = rec(r.comparison);
  const verdict = VERDICTS.find((item) => item === comparison.verdict) ?? 'insufficient';
  return {
    days: readCount(r.days),
    model: typeof r.model === 'string' && r.model !== '' ? r.model : null,
    treated: readArm(comparison.treated),
    holdout: readArm(comparison.holdout),
    errorRate: readRate(comparison.errorRate),
    repeatRate: readRate(comparison.repeatRate),
    verdict,
    fastTokens: readCount(r.fastTokens),
    tokensPerAvoidedFailure: rate(r.tokensPerAvoidedFailure),
    holdoutPercent: readCount(r.holdoutPercent),
  };
}

export async function getAgentEffect(
  days: number,
  model: string | null,
  signal?: AbortSignal,
): Promise<EffectView> {
  const search = new URLSearchParams({ days: String(days) });
  if (model) search.set('model', model);
  const payload = await adminRequest(`/agent/effect?${search.toString()}`, { signal });
  return normalizeEffect(readData(payload, 'agent effect'));
}
