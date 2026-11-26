import type { NeedSource } from '@/lib/agent/capability/needs';
import type { GraphCandidate } from '@/lib/agent/inject/budget';
import type { CapabilityId } from '@/lib/media/types';

type Json = Record<string, unknown>;

/** What the triage said about a request, as the `triage=` header segment prints it. */
export type TriageOutcome = 'hit' | 'none' | 'timeout' | 'late' | 'detached';

/** What a stage hands the injection besides the review: needs, a triage sentence, a header tag. */
export interface TurnExtra {
  needs?: ReadonlyMap<CapabilityId, NeedSource>;
  note?: string | null;
  triage?: TriageOutcome | null;
  /** The graph node this stage decided the turn should execute (spec GW 3.1). */
  graph?: GraphCandidate | null;
}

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
