import type { CapabilityKey, EgressKey, FailurePoint } from './verdicts';

/** One cell of the matrix: what is called, what goes wrong, and how the call leaves. */
export interface CaseSpec {
  capability: CapabilityKey;
  failure: FailurePoint;
  egress: EgressKey;
  /** An administrator is exempt from quota and storage caps, but still counted in the log. */
  isAdmin?: boolean;
}

export function nameOf(spec: CaseSpec): string {
  const caller = spec.isAdmin ? ' / admin' : '';
  return `${spec.capability} / ${spec.failure} / ${spec.egress}${caller}`;
}
