import { describe, expect, it } from 'vitest';
import { composeInjection, type ComposeInput } from '@/lib/agent/inject/compose';

/**
 * Golden bytes (spec P3-4, R3-2): the envelope produced when no organization guidance exists must
 * stay byte-identical to iteration 2. The snapshots were generated from the code as it was before
 * the guidance seam was opened.
 */
const LIMITS = { totalUnits: 3200, reviewMaxChars: 600, memoryUnits: 1200, geneUnits: 1600, bodyTopK: 2 };

const GENES = [
  { id: 'g_aaaaaaaa', type: 'knowledge', name: 'Run unit tests', trigger: 'when testing', body: 'Use npx vitest run.\nThen read the summary.', score: 0.9 },
  { id: 'g_bbbbbbbb', type: 'skill', name: 'Release notes', trigger: 'when shipping', body: 'Write a changelog entry.', score: 0.7 },
  { id: 'g_cccccccc', type: 'knowledge', name: 'Naming', trigger: '', body: 'Prefer verbs for functions.', score: 0.5 },
];

/**
 * The plan as iteration 2 produced it: the new, empty `guidance`, `capability`, `skill` and
 * `graph` lists are checked separately (an input without those blocks must leave all four empty).
 * The envelope text snapshots above still assert the bytes, which is the invariant that matters:
 * switching the graph layer off has to leave the envelope byte for byte as it was.
 */
function legacyPlan(out: ReturnType<typeof composeInjection>) {
  const { guidance, capability, skill, graph, ...rest } = out.plan;
  expect(guidance).toEqual([]);
  expect(capability).toEqual([]);
  expect(skill).toEqual([]);
  expect(graph).toEqual([]);
  return rest;
}

const base: ComposeInput = {
  review: null,
  pinned: [],
  related: [],
  genes: [],
  notice: null,
  limits: LIMITS,
};

describe('composeInjection golden bytes (no guidance)', () => {
  it('renders nothing for an empty input', () => {
    expect(composeInjection(base).text).toBeNull();
  });

  it('matches the snapshot with a review', () => {
    const out = composeInjection({
      ...base,
      review: { text: 'The last command failed; check the path.', turn: 3, label: 'fast-1' },
    });
    expect(out.text).toMatchSnapshot();
    expect(legacyPlan(out)).toMatchSnapshot();
  });

  it('matches the snapshot with pinned and related memories and genes', () => {
    const out = composeInjection({
      ...base,
      pinned: [{ id: 'm_pinned01', title: 'Style', body: 'Always use tabs.', score: 1 }],
      related: [{ id: 'm_related1', title: 'DB', body: 'The database is SQLite.', score: 0.6 }],
      genes: GENES,
    });
    expect(out.text).toMatchSnapshot();
    expect(legacyPlan(out)).toMatchSnapshot();
  });

  it('matches the snapshot with Chinese text and a notice', () => {
    const out = composeInjection({
      ...base,
      review: { text: '上一步命令失败了，请检查路径。', turn: 5, label: '快速模型' },
      pinned: [{ id: 'm_cn000001', title: '风格', body: '代码注释只写为什么。', score: 1 }],
      notice: 'The gateway saved the text.',
    });
    expect(out.text).toMatchSnapshot();
    expect(legacyPlan(out)).toMatchSnapshot();
  });
});
