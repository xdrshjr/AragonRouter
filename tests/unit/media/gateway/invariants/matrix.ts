import { afterAll, describe, it } from 'vitest';
import { runCase } from './harness';
import { assertInvariants } from './invariants';
import { nameOf, type CaseSpec } from './spec';
import {
  EGRESS_KEYS,
  FAILURE_POINTS,
  isVerdict,
  verdictFor,
  type CapabilityKey,
  type Verdict,
} from './verdicts';
import { startNodeWire, type NodeWire } from './wire';

export interface MatrixCase {
  spec: CaseSpec;
  verdict: Verdict;
}

/** Every applicable cell of the cartesian product for these capabilities. */
export function generateCases(capabilities: readonly CapabilityKey[]): MatrixCase[] {
  const cases: MatrixCase[] = [];
  for (const capability of capabilities) {
    for (const failure of FAILURE_POINTS) {
      for (const egress of EGRESS_KEYS) {
        const verdict = verdictFor(capability, failure, egress);
        if (isVerdict(verdict)) cases.push({ spec: { capability, failure, egress }, verdict });
      }
    }
  }
  return cases;
}

/**
 * Generate one test per applicable cell and run each through the real route handler with
 * the six invariants. The node wire (real sockets) is started once per file, lazily.
 */
export function defineMatrix(title: string, capabilities: readonly CapabilityKey[]): void {
  let wire: Promise<NodeWire> | null = null;
  const nodeWire = (): Promise<NodeWire> => (wire ??= startNodeWire());
  describe(title, () => {
    afterAll(async () => {
      if (wire) await (await wire).close();
    });
    for (const { spec, verdict } of generateCases(capabilities)) {
      it(nameOf(spec), async () => {
        const observation = await runCase(spec, spec.egress === 'direct' ? null : await nodeWire());
        assertInvariants(observation, verdict);
      });
    }
  });
}
