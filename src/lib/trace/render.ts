import { renderEnvelopeLines, type EnvelopeLine, type EnvelopeSegmentKind } from '@/lib/agent/inject/blocks';
import type { Composition } from '@/lib/agent/inject/compose';
import type { BudgetPlan } from '@/lib/agent/inject/budget';

/**
 * C-TRACE: the data behind the RSI tab (spec §5.4, RV-01).
 *
 * This module produces **no text of its own**. It asks `renderEnvelopeLines()` for the lines -
 * the very function `renderEnvelope()` joins - and adds the two things an administrator needs
 * and the model does not: where each line sits in the full text, and what it cost.
 *
 * That split is the point of the RV-01 correction. A second renderer would drift from the real
 * injection the first time an envelope changed, and "the panel shows what the model received"
 * would quietly become false. Here it is true by construction.
 */

/** One envelope line with its position in the full text and its budget share. */
export interface RenderedSegment extends EnvelopeLine {
  /** Character range `[start, end)` in the full text, for range highlighting in the UI. */
  range: { start: number; end: number };
  /** Units this line cost, taken from the `BudgetPlan`; `0` for tags, rules and the notice. */
  units: number;
}

/** What the RSI tab renders. */
export interface RenderedInjection {
  /** Line by line, in injection order; `range` is already accumulated over the full text. */
  segments: RenderedSegment[];
  /** Identical to `renderEnvelope()`; `null` when nothing was injected (render no panel). */
  text: string | null;
  totalUnits: number;
  placement: 'tail' | 'system';
}

/**
 * Units of one placed entity, read from the same `BudgetPlan` the activity stream stores.
 *
 * This is why the two numbers can never disagree: `recordInjection()` writes the plan, and the
 * panel reads it back by id instead of counting characters a second time.
 *
 * `chargedAlready` is what keeps a multi-line entity honest: a gene's head and each body line
 * all carry the gene's `refId`, so the entity's units are attributed once - on its first line -
 * instead of once per line.
 */
function unitsOfItem(
  plan: BudgetPlan,
  kind: EnvelopeSegmentKind,
  refId: string | null,
  chargedAlready: ReadonlySet<string>,
): number {
  if (!refId || chargedAlready.has(`${kind}:${refId}`)) return 0;
  if (kind === 'gene') return plan.genes.find((entry) => entry.id === refId)?.units ?? 0;
  if (kind === 'memory') return plan.memories.find((entry) => entry.id === refId)?.units ?? 0;
  if (kind === 'skill') return plan.skill.find((entry) => entry.id === refId)?.units ?? 0;
  if (kind === 'guidance') return plan.guidance.find((entry) => entry.id === refId)?.units ?? 0;
  return 0;
}

/**
 * Whole-block units, charged once - on the block's first line.
 *
 * `plan.review` is a boolean and `plan.capability` / `plan.graph` charge their units to the
 * block rather than to each rendered line, so they need the "has this block been charged
 * already" test that a plain lookup does not give.
 */
function unitsOfBlock(
  plan: BudgetPlan,
  kind: EnvelopeSegmentKind,
  linesSoFar: readonly EnvelopeLine[],
): number {
  if (kind === 'capability') {
    if (linesSoFar.some((line) => line.kind === 'capability')) return 0;
    return plan.capability.reduce((sum, entry) => sum + entry.units, 0);
  }
  if (kind === 'graph') {
    if (linesSoFar.some((line) => line.kind === 'graph')) return 0;
    return plan.graph.reduce((sum, entry) => sum + entry.units, 0);
  }
  return 0;
}

/**
 * Turn a composition into the panel's segments.
 *
 * Three invariants hold here, each asserted by `tests/unit/trace/inject-render.test.ts`:
 *  1. `text` equals the real injection - both `null`, or byte-identical;
 *  2. `segments.map(s => s.text).join('\n') === text`;
 *  3. ranges abut, ascend, and their widths total `text.length` (no character counted twice,
 *     none missed - which is what keeps the left-hand highlight aligned with the right list).
 */
export function renderInjection(
  composition: Composition,
  placement: 'tail' | 'system' = 'tail',
): RenderedInjection {
  // No recorded content means there is nothing honest to show: an older caller, or the
  // preview endpoint. Report "not injected" instead of inventing a panel (AC-4, `null` side).
  const lines = composition.content ? renderEnvelopeLines(composition.content) : null;
  if (lines === null) {
    return { segments: [], text: null, totalUnits: composition.plan.units, placement };
  }
  const segments: RenderedSegment[] = [];
  const charged = new Set<string>();
  let cursor = 0;
  for (const line of lines) {
    const start = cursor;
    const end = start + line.text.length;
    const perItem = unitsOfItem(composition.plan, line.kind, line.refId, charged);
    if (line.refId && perItem > 0) charged.add(`${line.kind}:${line.refId}`);
    segments.push({
      ...line,
      range: { start, end },
      units: perItem + unitsOfBlock(composition.plan, line.kind, segments),
    });
    // Each join contributes exactly one newline, so the cursor tracks text offsets and the
    // final line ends precisely at `text.length`.
    cursor = end + 1;
  }
  return {
    segments,
    text: lines.map((line) => line.text).join('\n'),
    totalUnits: composition.plan.units,
    placement,
  };
}
