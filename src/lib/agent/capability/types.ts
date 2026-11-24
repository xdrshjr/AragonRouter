import type { CapabilityId, MediaFailureCode } from '@/lib/media/types';

/**
 * Why a capability was offered: the deterministic gate, the fast model, a refusal, a follow-up,
 * the triage, and (round 3) the arrival menu.
 */
export type CapabilitySource = 'lexicon' | 'reflection' | 'gap' | 'sticky' | 'intake' | 'menu';

/** Every source the aggregate may carry: a value missing here is silently dropped by `stats.ts`. */
export const CAPABILITY_SOURCES: readonly CapabilitySource[] = [
  'lexicon',
  'reflection',
  'gap',
  'sticky',
  'intake',
  'menu',
] as const;

/**
 * `card`: full cards; `continue`: a short reminder; `pointer`: "the Studio can do it";
 * `reminder`: the task ledger re-sending compact cards because the Agent has not called yet;
 * `menu`: the deterministic arrival menu (round 3), the only mode that never mints a pass.
 */
export type CapabilityMode = 'card' | 'continue' | 'pointer' | 'reminder' | 'menu';

/** The card wording a block carries: `cap-v1` permissive, `cap-v2` directive (spec CA2 15.4.6). */
export type CapabilityVersion = 'cap-v1' | 'cap-v2';

/** One capability of a `card` block, rendered twice so the budget can pick the form that fits. */
export interface CapabilityItem {
  id: CapabilityId;
  source: CapabilitySource;
  full: string;
  compact: string;
}

/**
 * What goes into the envelope (spec CA 5.7). Only text built by code ends up here; the budget
 * decides per item whether the full or the compact form is placed, and never cuts one.
 */
export interface CapabilityPlan {
  mode: CapabilityMode;
  /** Lines every form shares (the intro, base and auth for a card; the whole text otherwise). */
  head: string;
  items: CapabilityItem[];
  ids: CapabilityId[];
  sources: CapabilitySource[];
  version: CapabilityVersion;
  /** The media error code this block answers (round 3); only failure-response blocks carry one. */
  reactsTo?: MediaFailureCode;
}

/** A capability the conversation wanted that this member cannot use right now. */
export interface UnmetHit {
  id: CapabilityId;
  source: CapabilitySource;
}

export interface CapabilityOutcome {
  plan: CapabilityPlan | null;
  unmet: UnmetHit[];
}

export const NO_CAPABILITY: CapabilityOutcome = { plan: null, unmet: [] };

/** The block as it will be rendered: text already assembled, one mode. */
export interface CapabilityBlock {
  mode: CapabilityMode;
  text: string;
  version: CapabilityVersion;
}
