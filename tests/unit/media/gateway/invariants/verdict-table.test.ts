import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { runCase } from './harness';
import { assertInvariants } from './invariants';
import { generateCases } from './matrix';
import type { Observation } from './observe';
import {
  EGRESS_KEYS,
  FAILURE_POINTS,
  FAMILY_OF,
  isVerdict,
  verdictFor,
  type CapabilityKey,
  type Verdict,
} from './verdicts';

/**
 * AC-43: the verdict table is part of the evidence, so the table itself is tested.
 *  - it is independent of the code it judges (a static scan, L-22);
 *  - every cell of the product is accounted for, and every `n/a` / `covered` says why;
 *  - it states the money rules by itself, so a slip in a cell cannot hide behind the harness;
 *  - and the six invariants can actually fail (each detector is fed a corrupted observation).
 */

function sourceOf(file: string): string {
  return fs.readFileSync(fileURLToPath(new URL(`./${file}`, import.meta.url)), 'utf8');
}

const CAPABILITIES = Object.keys(FAMILY_OF) as CapabilityKey[];
const MIN_REASON_LENGTH = 25;
const ORACLE_FILES = ['verdict-types.ts', 'verdict-rows.ts', 'verdicts.ts'];
const FORBIDDEN_IMPORT = /from\s+['"][^'"]*(classify|admission|access|quota|attempt)/;
const IMPORT_SOURCE = /from\s+['"]([^'"]+)['"]/g;

describe('the oracle is independent of the implementation', () => {
  it('imports nothing but its own files, so classify / admission cannot reach it', () => {
    for (const file of ORACLE_FILES) {
      const source = sourceOf(file);
      const imported = [...source.matchAll(IMPORT_SOURCE)].map((match) => match[1]);
      for (const path of imported) {
        expect(['./verdict-types', './verdict-rows'], `${file} imports ${path}`).toContain(path);
      }
      expect(source, file).not.toMatch(/\brequire\s*\(/);
      expect(source, file).not.toMatch(/\bimport\s*\(/);
      expect(source, file).not.toMatch(FORBIDDEN_IMPORT);
    }
  });

  it('is not fed by the code under test anywhere in the harness either', () => {
    for (const file of ['invariants.ts', 'harness.ts', 'matrix.ts', 'observe.ts']) {
      expect(sourceOf(file), file).not.toMatch(
        /from\s+['"]@\/lib\/media\/(classify|gateway\/admission)['"]/,
      );
    }
  });
});

describe('the table accounts for every cell of the product', () => {
  const cells = CAPABILITIES.flatMap((capability) =>
    FAILURE_POINTS.flatMap((failure) =>
      EGRESS_KEYS.map((egress) => ({ capability, failure, egress })),
    ),
  );

  it('covers every capability x failure point x egress path', () => {
    const expected = CAPABILITIES.length * FAILURE_POINTS.length * EGRESS_KEYS.length;
    expect(cells).toHaveLength(expected);
  });

  it('gives every skipped cell a reason a reviewer can argue with', () => {
    for (const spec of cells) {
      const cell = verdictFor(spec.capability, spec.failure, spec.egress);
      if (isVerdict(cell)) continue;
      const reason = 'na' in cell ? cell.na : cell.covered;
      const name = `${spec.capability}/${spec.failure}/${spec.egress}`;
      expect(reason.length, name).toBeGreaterThan(MIN_REASON_LENGTH);
    }
  });

  it('generates at least one hundred cases, and every capability gets several', () => {
    const generated = generateCases(CAPABILITIES);
    expect(generated.length).toBeGreaterThanOrEqual(100);
    for (const capability of CAPABILITIES) {
      const own = generated.filter((entry) => entry.spec.capability === capability);
      expect(own.length, capability).toBeGreaterThan(5);
    }
  });

  it('exercises the three egress paths and every failure point of the design', () => {
    const generated = generateCases(CAPABILITIES);
    for (const egress of EGRESS_KEYS) {
      expect(generated.some((entry) => entry.spec.egress === egress)).toBe(true);
    }
    for (const failure of FAILURE_POINTS) {
      expect(generated.some((entry) => entry.spec.failure === failure), failure).toBe(true);
    }
  });
});

/** The money rules, stated again in the plainest way, over every verdict in the table. */
describe('the table obeys the money rules by itself', () => {
  const verdicts = generateCases(CAPABILITIES);
  const PAID = new Set<CapabilityKey>(['image', 'batch', 'speech', 'stream', 'video']);
  /** After these the upstream may already be working: nothing of the unit may come back. */
  const MAY_BE_BILLED = ['cut', 'gateway502', 'abort', 'storage', 'abort_download'];
  const nameOf = (spec: { capability: string; failure: string }): string =>
    `${spec.capability}/${spec.failure}`;
  const total = (delivered: Verdict['delivered']): number =>
    typeof delivered === 'number' ? delivered : delivered[0] + delivered[1];

  it('never refunds a paid call that may have been billed (I2)', () => {
    for (const { spec, verdict } of verdicts) {
      if (!PAID.has(spec.capability) || !MAY_BE_BILLED.includes(spec.failure)) continue;
      expect(verdict.refunded, nameOf(spec)).toBe(0);
    }
  });

  it('refunds only what was reserved, and nothing when nothing was reserved', () => {
    for (const { spec, verdict } of verdicts) {
      expect(verdict.refunded, nameOf(spec)).toBeLessThanOrEqual(verdict.reserved);
      if (verdict.reserved === 0) expect(verdict.refunded, nameOf(spec)).toBe(0);
    }
  });

  it('never delivers a paid POST twice for one item once its answer was lost (I1)', () => {
    for (const { spec, verdict } of verdicts) {
      if (spec.failure !== 'cut' && spec.failure !== 'gateway502') continue;
      if (!PAID.has(spec.capability)) continue;
      const items = spec.capability === 'batch' ? 3 : 1;
      expect(total(verdict.delivered), nameOf(spec)).toBe(items);
    }
  });

  it('says a success carries no error code and a hang-up has none to pin', () => {
    for (const { spec, verdict } of verdicts) {
      const name = `${nameOf(spec)}/${spec.egress}`;
      if (verdict.status === 'gone') expect(verdict.code, name).toBeUndefined();
      else if (verdict.status < 300) expect(verdict.code, name).toBeNull();
      else expect(typeof verdict.code, name).toBe('string');
    }
  });

  it('audits a refusal only where §5.4 says so, and every started call', () => {
    for (const { spec, verdict } of verdicts) {
      const isUnauditedRefusal =
        verdict.reserved === 0 && spec.failure !== 'tier' && verdict.status !== 'gone';
      expect(verdict.logRows, nameOf(spec)).toBe(isUnauditedRefusal ? 0 : 1);
    }
  });
});

/** Each detector fires when fed a corrupted observation of a real call. */
describe('the six invariants can fail', () => {
  async function realOk(): Promise<{ observation: Observation; verdict: Verdict }> {
    const spec = { capability: 'image', failure: 'ok', egress: 'direct' } as const;
    const observation = await runCase(spec, null);
    const verdict = verdictFor('image', 'ok', 'direct');
    if (!isVerdict(verdict)) throw new Error('the control cell must be a verdict');
    return { observation, verdict };
  }

  it('passes on the real, uncorrupted call', async () => {
    const { observation, verdict } = await realOk();
    expect(() => assertInvariants(observation, verdict)).not.toThrow();
  });

  it('notices an extra upstream call (I1), a lost refund (I2) and a changed route', async () => {
    const { observation, verdict } = await realOk();
    const twice = { ...verdict, delivered: [2, 0] } as const;
    expect(() => assertInvariants(observation, twice)).toThrow(/I1/);
    expect(() => assertInvariants(observation, { ...verdict, route: 'key' })).toThrow(/I1/);
    expect(() => assertInvariants(observation, { ...verdict, refunded: 1 })).toThrow(/I2/);
    expect(() => assertInvariants({ ...observation, usedAfter: 0 }, verdict)).toThrow(/I2/);
  });

  it('notices a slot that was not given back (I3)', async () => {
    const { observation, verdict } = await realOk();
    const leaked = { ...observation, counters: { inflight: 1, submitting: 0 } };
    expect(() => assertInvariants(leaked, verdict)).toThrow(/I3/);
  });

  it('notices an orphan file, a stray .part and a dangling row (I4)', async () => {
    const { observation, verdict } = await realOk();
    const orphan = { ...observation, files: [...observation.files, 'aa/bb/orphan.png'] };
    expect(() => assertInvariants(orphan, verdict)).toThrow(/I4/);
    const part = { ...observation, files: [...observation.files, 'x.part'] };
    expect(() => assertInvariants(part, verdict)).toThrow(/I4/);
    const paths = [...observation.assetPaths, 'cc/dd/gone.png'];
    expect(() => assertInvariants({ ...observation, assetPaths: paths }, verdict)).toThrow(/I4/);
  });

  it('notices a missing, doubled or disagreeing log row (I5)', async () => {
    const { observation, verdict } = await realOk();
    const [row = {}] = observation.logs;
    const withLogs = (logs: Array<Record<string, unknown>>): Observation => ({
      ...observation,
      logs,
    });
    expect(() => assertInvariants(withLogs([]), verdict)).toThrow(/I5/);
    expect(() => assertInvariants(withLogs([row, row]), verdict)).toThrow(/I5/);
    expect(() => assertInvariants(withLogs([{ ...row, status: 500 }]), verdict)).toThrow(/I5/);
    expect(() => assertInvariants(withLogs([{ ...row, error: 'x' }]), verdict)).toThrow(/I5/);
  });

  it('notices a key, a host or an operator word in a body or a header (I6)', async () => {
    const { observation, verdict } = await realOk();
    const [firstSecret = ''] = observation.needles;
    for (const needle of [firstSecret, 'p0.stub', 'invalid_credentials', 'Bearer x']) {
      const body = { ...observation, bodyText: `${observation.bodyText} ${needle}` };
      expect(() => assertInvariants(body, verdict), needle).toThrow(/I6/);
    }
    const headers = new Headers(observation.headers);
    headers.set('x-upstream', 'http://p1.stub');
    expect(() => assertInvariants({ ...observation, headers }, verdict)).toThrow(/I6/);
  });
});
