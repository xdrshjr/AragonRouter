import { isTokenFieldError } from '@/lib/agent/fast/payload';

export type ProbeVerdict = 'accepted' | 'rejected' | 'inconclusive';

/** What a single target tells the administrator to do with that model's placement. */
export type TargetRecommendation = 'tail' | 'system' | 'none' | null;

export interface ShapeResult {
  verdict: ProbeVerdict;
  status: number | null;
  /** Redacted upstream text, at most 200 characters; empty when accepted. */
  excerpt: string;
  latencyMs: number;
}

export const EXCERPT_MAX = 200;

const MODEL_UNKNOWN =
  /model[^.]{0,40}(not found|does not exist|not exist|unknown|invalid)|unknown model|no such model/i;

/**
 * Read one answer. Only a 400/422 that is neither a token-field complaint nor an unknown model
 * counts as a rejection of the shape; credentials, throttling, outages and timeouts say
 * nothing about it.
 */
export function classifyProbe(status: number | null, text: string): ProbeVerdict {
  if (status === null) return 'inconclusive';
  if (status >= 200 && status < 300) return 'accepted';
  if (status !== 400 && status !== 422) return 'inconclusive';
  if (isTokenFieldError(status, text) || MODEL_UNKNOWN.test(text)) return 'inconclusive';
  return 'rejected';
}

/** One target's conclusion; `system` is only probed after the tail shape was rejected. */
export function recommendFor(shapes: {
  tail_after_tool: ShapeResult;
  system: ShapeResult | null;
}): TargetRecommendation {
  const tail = shapes.tail_after_tool.verdict;
  if (tail === 'accepted') return 'tail';
  if (tail !== 'rejected' || !shapes.system) return null;
  if (shapes.system.verdict === 'accepted') return 'system';
  return shapes.system.verdict === 'rejected' ? 'none' : null;
}

/**
 * The per-model conclusion over every probed target. Mixed answers deliberately give no
 * recommendation: a target that took the tail shape was never probed with `system`.
 */
export function mergeRecommendations(list: readonly TargetRecommendation[]): TargetRecommendation {
  if (list.length === 0) return null;
  if (list.includes('none')) return 'none';
  if (list.includes(null)) return null;
  if (list.every((item) => item === 'tail')) return 'tail';
  return list.every((item) => item === 'system') ? 'system' : null;
}
