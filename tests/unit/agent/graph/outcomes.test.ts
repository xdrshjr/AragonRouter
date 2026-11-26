/**
 * AC-GW-38, second half: every `GRAPH_STEP_OUTCOMES` value must have a writer.
 *
 * The defect this guards against is invisible to any behavioural test: `timeout` sat in the enum,
 * in the `CHECK` constraint and in the console dictionary for a whole review round while **no code
 * path could ever produce it**. Nothing failed, because nothing asserted the value was reachable.
 *
 * So this case does not exercise behaviour - it reads the source. A value counts as reachable when
 * either
 *   (a) a module under `src/lib/agent/graph/` spells it as a quoted literal *and* persists a step,
 *       i.e. the literal is in a file that actually calls `reportStepOutcome`; or
 *   (b) the value is in `GRAPH_CLIENT_OUTCOMES`, in which case a client module that validates
 *       against that list and persists the result is its writer.
 *
 * A new outcome added without either path turns this red, which is the whole point.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  GRAPH_CLIENT_OUTCOMES,
  GRAPH_STEP_OUTCOMES,
  type GraphStepOutcome,
} from '@/lib/agent/graph/types';

const GRAPH_DIR = join(process.cwd(), 'src/lib/agent/graph');
const PERSISTS_A_STEP = 'reportStepOutcome';

interface ModuleSource {
  file: string;
  text: string;
}

function graphModules(): ModuleSource[] {
  return readdirSync(GRAPH_DIR)
    .filter((name) => name.endsWith('.ts'))
    .map((name) => ({ file: name, text: readFileSync(join(GRAPH_DIR, name), 'utf8') }));
}

/** `(a)` - the literal sits in a module that persists step rows. */
function literalWriters(outcome: GraphStepOutcome, modules: ModuleSource[]): string[] {
  return modules
    .filter((module) => module.text.includes(PERSISTS_A_STEP))
    .filter((module) => module.text.includes(`'${outcome}'`) || module.text.includes(`\`${outcome}\``))
    .map((module) => module.file);
}

/** `(b)` - the value belongs to the client subset and a persisting module validates against it. */
function clientWriters(outcome: GraphStepOutcome, modules: ModuleSource[]): string[] {
  if (!(GRAPH_CLIENT_OUTCOMES as readonly string[]).includes(outcome)) return [];
  return modules
    .filter((module) => module.text.includes(PERSISTS_A_STEP))
    .filter((module) => module.text.includes('GRAPH_CLIENT_OUTCOMES'))
    .map((module) => module.file);
}

describe('step outcome coverage (AC-GW-38)', () => {
  const modules = graphModules();

  it('finds the modules it is meant to inspect', () => {
    // A silent zero here would make every assertion below vacuously true.
    expect(modules.length).toBeGreaterThan(20);
    expect(modules.filter((module) => module.text.includes(PERSISTS_A_STEP)).length).toBeGreaterThan(0);
  });

  it('gives every outcome at least one writer', () => {
    const unowned = GRAPH_STEP_OUTCOMES.filter((outcome) => {
      const writers = [...literalWriters(outcome, modules), ...clientWriters(outcome, modules)];
      return writers.length === 0;
    });
    expect(unowned).toEqual([]);
  });

  it('names the writer of each outcome, so a regression points at the file', () => {
    // `timeout` is the regression this test was written for: it had no writer at all.
    const timeoutWriters = literalWriters('timeout', modules);
    expect(timeoutWriters).toContain('advance.ts');

    // The client owns exactly three words; the platform owns the other two (spec GW §5, P2-4).
    expect(clientWriters('blocked', modules).length).toBeGreaterThan(0);
    expect(clientWriters('skipped', modules).length).toBeGreaterThan(0);
    expect(literalWriters('deviated', modules)).toContain('inspector.ts');
    expect(literalWriters('ok', modules)).toContain('inspector.ts');
  });
});
