type Json = Record<string, unknown>;

/**
 * A preflight review that has been planned but not yet waited for (spec P2-5.1). `run` never
 * throws and never rejects: it waits for the review under a bound, then composes the injection.
 */
export interface PreflightTicket {
  run(signal: AbortSignal | undefined): Promise<AgentTurn>;
}

/** The result of looking at one request; `PASSTHROUGH` is the "nothing happened" value. */
export interface AgentTurn {
  /** False: the body is the caller's own object and the response must not be wrapped. */
  active: boolean;
  body: Json;
  /** Compact code for `request_logs.agent_applied` (`r1g2m3`); `null` when nothing was injected. */
  applied: string | null;
  tap(response: Response, stream: boolean): Response;
  /** Set only on the synchronous pass of a preflight request; the relay awaits it. */
  preflight: PreflightTicket | null;
}
