/**
 * Stable error codes of the graph surface (spec GW §6.4).
 *
 * `AGENT_ERROR_STATUS` is a closed key set, so the twelve `GRAPH_*` codes cannot be added to
 * it without either widening a public union or renaming existing codes. The graph layer
 * therefore owns its own table and `graph/api.ts` adapts a `GraphError` into an `AgentError`
 * at the boundary - the guards of `src/lib/agent/http.ts` do the actual HTTP mapping.
 */

export const GRAPH_ERROR_STATUS = {
  GRAPH_VALIDATION: 400,
  GRAPH_CYCLE: 400,
  GRAPH_UNREACHABLE_NODE: 400,
  GRAPH_LIMIT_REACHED: 409,
  GRAPH_NOT_FOUND: 404,
  GRAPH_CONFLICT: 409,
  GRAPH_RUN_NOT_FOUND: 404,
  GRAPH_RUN_FINISHED: 409,
  GRAPH_DISABLED: 403,
  GRAPH_PAYLOAD_TOO_LARGE: 413,
  GRAPH_PLAN_UNAVAILABLE: 503,
  GRAPH_PLAN_FAILED: 502,
} as const;

export type GraphErrorCode = keyof typeof GRAPH_ERROR_STATUS;

export class GraphError extends Error {
  readonly code: GraphErrorCode;
  readonly status: number;
  readonly details: Readonly<Record<string, unknown>> | undefined;

  constructor(code: GraphErrorCode, message: string, details?: Record<string, unknown>) {
    super(message);
    this.name = 'GraphError';
    this.code = code;
    this.status = GRAPH_ERROR_STATUS[code];
    this.details = details;
  }
}

/** A field or structure problem: `400 GRAPH_VALIDATION`. */
export function graphValidationError(path: string, message: string): GraphError {
  return new GraphError('GRAPH_VALIDATION', message, { path });
}

/**
 * "Not found, or not yours": one response for both, so the route is never an existence
 * oracle for somebody else's id (spec GW §6.1).
 */
export function graphNotFound(what = 'graph'): GraphError {
  return new GraphError('GRAPH_NOT_FOUND', `${what} not found`);
}

export function graphRunNotFound(): GraphError {
  return new GraphError('GRAPH_RUN_NOT_FOUND', 'run not found');
}

export function graphConflict(message: string, details?: Record<string, unknown>): GraphError {
  return new GraphError('GRAPH_CONFLICT', message, details);
}

export function graphDisabled(message = 'graph workflows are switched off on this gateway'): GraphError {
  return new GraphError('GRAPH_DISABLED', message);
}

export function graphTooLarge(message: string): GraphError {
  return new GraphError('GRAPH_PAYLOAD_TOO_LARGE', message);
}

/** The cycle response carries the node ids in the order the cycle walks them. */
export function graphCycleError(cycle: readonly string[]): GraphError {
  return new GraphError('GRAPH_CYCLE', 'the graph contains a cycle', { cycle: [...cycle] });
}
