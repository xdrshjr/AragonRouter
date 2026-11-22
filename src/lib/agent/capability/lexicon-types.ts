import type { CapabilityId } from '@/lib/media/types';

/**
 * One intent rule (spec CA 5.5). `strong` must match and `veto` must not. A bare noun is never
 * a strong match: ambiguous wording is left to the fast model, so the deterministic gate stays
 * precise. Neither pattern may carry the `g` or `y` flag (a stateful regex is a hidden bug).
 */
export interface LexiconRule {
  id: CapabilityId;
  /** Stable name (`zh.image.draw`), shown in the dry-run and counted in statistics. */
  rule: string;
  strong: RegExp;
  veto?: RegExp;
}

/** A language pack: rules are tried in order. */
export type Lexicon = readonly LexiconRule[];
