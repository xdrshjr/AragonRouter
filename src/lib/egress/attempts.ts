import { getAirportMaxNodeAttempts } from '@/lib/env';
import { recordEgressFailure, recordEgressSuccess } from './nodes/state';
import {
  EgressEngineError, EgressError, isNodeAttempt, type EgressAttempt, type EgressPlan,
} from './types';
import type { RelayLogBase } from '@/lib/logs';

/**
 * The node retry loop of one upstream call, shared by every caller that has a plan.
 *
 * It lives in the egress module (not in `relay-pool.ts`) because three callers need it -
 * the plain relay, the routed relay and model discovery - and `relay-pool.ts` imports
 * `providers.ts`, so hosting it there would make `providers -> relay-pool -> providers` a
 * cycle in the source graph.
 */

export interface EgressSendResult {
  response: Response;
  attempt: EgressAttempt;
  nodeAttempts: number;
}

/**
 * Send one upstream call, walking up to `AIRPORT_MAX_NODE_ATTEMPTS` nodes on tunnel failure.
 *
 * The node retry consumes candidate slots but not the credential budget: the next key's call
 * index has already moved on, so "key 1 from node 0 and 1, key 2 from node 2" falls out
 * naturally. A `direct` attempt is never booked, which is why the record helpers take the
 * whole union instead of a node.
 *
 * @throws EgressError when every node of the attempt failed (the pool then reports an
 *   unavailable egress and does not blame the key), when the plan has nothing to offer, or
 *   when `retryAfterSend` is `false` and the failure came after the request was written.
 * @throws EgressEngineError when the engine itself cannot build a tunnel; that is rethrown
 *   without booking anything against the nodes, because their health is not the problem.
 */
export async function sendThroughPlan(input: {
  plan: EgressPlan;
  callIndex: number;
  sendOnce: (attempt: EgressAttempt) => Promise<Response>;
  maxNodeAttempts?: number;
  now?: () => number;
  /**
   * Whether a failure *after* the request was written may be repeated through the next node.
   * Defaults to `true` (every LLM call). A paid, non-idempotent call passes `false`: the
   * upstream may already have started the work, so the failure is thrown at once instead of
   * being sent again.
   */
  retryAfterSend?: boolean;
}): Promise<EgressSendResult> {
  const limit = Math.max(1, input.maxNodeAttempts ?? getAirportMaxNodeAttempts());
  const now = input.now ?? Date.now;
  let lastError: EgressError | null = null;
  for (let index = 0; index < limit; index += 1) {
    const attempt = input.plan.attemptAt(input.callIndex + index);
    const startedAt = now();
    try {
      const response = await input.sendOnce(attempt);
      recordEgressSuccess(attempt, now() - startedAt);
      return { response, attempt, nodeAttempts: index + 1 };
    } catch (error) {
      if (error instanceof EgressEngineError) throw error;
      if (!(error instanceof EgressError)) throw error;
      recordEgressFailure(attempt, error);
      lastError = error;
      if (input.retryAfterSend === false && error.requestSent) throw error;
    }
  }
  throw lastError ?? new EgressError('no egress attempt available');
}

/** Write the egress columns of a log row from the attempt that finally served. */
export function applyEgressTrace(
  logBase: RelayLogBase,
  attempt: EgressAttempt,
  attempts: number,
): void {
  if (!isNodeAttempt(attempt)) {
    // NULL, not a sentinel: a direct request has no egress concept at all, so the column
    // stays empty exactly like `route_id` does for a non-routed row.
    logBase.egressAttempts = null;
    logBase.egressAirportId = null;
    logBase.egressNodeId = null;
    logBase.egressNodeName = null;
    return;
  }
  logBase.egressAttempts = attempts;
  logBase.egressAirportId = attempt.node.airportId;
  logBase.egressNodeId = attempt.node.id;
  // The node *name* only: a log row must not become a map of the egress topology.
  logBase.egressNodeName = attempt.node.name;
}
