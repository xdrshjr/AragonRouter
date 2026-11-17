import { ROWS } from './verdict-rows';
import {
  FAILURE_POINTS,
  FAMILY_OF,
  isVerdict,
  type CapabilityKey,
  type Cell,
  type Covered,
  type EgressKey,
  type FailurePoint,
} from './verdict-types';

export * from './verdict-types';

/**
 * The oracle of the billing-invariant matrix (spec §16.4 W3-4, AC-43): `verdictFor` answers, for
 * every cell of the product, what should happen (`verdict-rows.ts`) or why the cell is not run.
 */
/* ------------------------------------------------------------------ *
 * Cells that are specified but not run, because another cell proves them
 * ------------------------------------------------------------------ */

/**
 * Once a tunnel has carried the request, which node it was is no longer consulted: the
 * upstream's answer alone decides what happens next. So these points run through one node;
 * the two-node plan only matters where a tunnel can fail (`dial`, `dial_all`, `cut`).
 */
const NODE_COUNT_INDIFFERENT: ReadonlySet<FailurePoint> = new Set([
  'auth401',
  'auth403',
  'auth_all',
  'rate429',
  'rate_all',
  'server503',
  'server_all',
  'gateway502',
  'rejected',
  'bad_answer',
  'partial',
  'artifact',
  'artifact_partial',
  'storage',
  'abort',
  'abort_download',
  'stream_break',
  'stream_cancel',
  'stream_abort',
]);

interface Pruning {
  capabilities: readonly CapabilityKey[];
  failures: readonly FailurePoint[];
  /** Egress cells that are still run; every other egress of the match is covered. */
  keeps?: readonly EgressKey[];
  reason: string;
}

const SIBLING_SEARCHES: readonly CapabilityKey[] = ['search_videos', 'search_sounds'];
const SIBLING_RUNS: readonly FailurePoint[] = ['ok', 'planning', 'auth403', 'server503'];

const PRUNINGS: readonly Pruning[] = [
  {
    capabilities: SIBLING_SEARCHES,
    failures: FAILURE_POINTS.filter((failure) => !SIBLING_RUNS.includes(failure)),
    reason:
      'the three searches run one function (`searchCapability`); only their adapters differ, ' +
      'and every failure point below the adapter is proven by `search_images`',
  },
  {
    capabilities: SIBLING_SEARCHES,
    failures: ['planning', 'auth403', 'server503'],
    keeps: ['direct'],
    reason:
      'the sibling searches differ from `search_images` in the adapter (and, for 403, in the ' +
      'preset\'s reading of it), not in the egress',
  },
  {
    capabilities: ['batch', 'stream'],
    failures: ['tier'],
    reason: 'admission is one function and these paths call it exactly as `image` / `speech` do',
  },
  {
    capabilities: ['batch'],
    failures: ['dial_all', 'auth403', 'gateway502'],
    reason:
      'every item of a batch is an independent single call: `image` proves dial_all, `auth401` ' +
      'proves 403 and `cut` proves a middle box\'s 502 (the same `submission_unknown` rule)',
  },
  {
    capabilities: ['stream'],
    failures: ['stream_budget'],
    keeps: ['direct'],
    reason:
      'a fake clock drives the budget timer but not real sockets; the timer is the same code ' +
      'on every path, so the direct cell proves it',
  },
  {
    capabilities: ['stream', 'video'],
    failures: ['auth403', 'auth_all', 'rate_all', 'server_all'],
    reason:
      'the same preset answers with the same statuses, so the same classifier row decides; ' +
      '`speech` and `image` run the rows',
  },
];

function pruningFor(
  capability: CapabilityKey,
  failure: FailurePoint,
  egress: EgressKey,
): Covered | null {
  const rule = PRUNINGS.find(
    (entry) =>
      entry.capabilities.includes(capability) &&
      entry.failures.includes(failure) &&
      !entry.keeps?.includes(egress),
  );
  if (rule) return { covered: rule.reason };
  if (egress === 'node2' && NODE_COUNT_INDIFFERENT.has(failure)) {
    return {
      covered:
        'the node count is not consulted once a tunnel carried the request; the node1 cell ' +
        'proves it',
    };
  }
  return null;
}

/**
 * The verdict for one cell of the matrix.
 *
 * @returns a `Verdict` to run, or `NotApplicable` / `Covered` with the reason it is not run.
 */
export function verdictFor(
  capability: CapabilityKey,
  failure: FailurePoint,
  egress: EgressKey,
): Cell {
  const row = ROWS[failure];
  const cells = row.cells[FAMILY_OF[capability]];
  if (!cells) return { na: row.elsewhere || 'not applicable' };
  const cell = cells[egress];
  if (!isVerdict(cell)) return cell;
  return pruningFor(capability, failure, egress) ?? cell;
}

/** The rule a row was derived from (for failure messages and the table review). */
export function ruleOf(failure: FailurePoint): string {
  return ROWS[failure].why;
}
