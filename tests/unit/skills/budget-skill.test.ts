import { describe, expect, it } from 'vitest';
import { allocateBudget, type SkillCardCandidate } from '@/lib/agent/inject/budget';
import { renderEnvelope } from '@/lib/agent/inject/blocks';
import { appliedCode, headerValue } from '@/lib/agent/pipeline';

function card(id: string, slug: string, body: string): SkillCardCandidate {
  return {
    id,
    slug,
    full: `- [${slug}] v1 · when: x\n${body}`,
    compact: `- [${slug}] v1 · when: x · steps: 1) a`,
    score: 1,
    pinned: false,
  };
}

const BASE_LIMITS = {
  totalUnits: 3200,
  reviewMaxChars: 600,
  memoryUnits: 1200,
  geneUnits: 1600,
  bodyTopK: 2,
  guidanceUnits: 800,
  capabilityUnits: 2000,
  skillUnits: 900,
  skillBodyUnits: 1400,
};

describe('skill budget (AC-SK-09)', () => {
  it('places a full card when it fits the sub-pool', () => {
    const allocation = allocateBudget({
      review: null,
      pinned: [],
      related: [],
      genes: [],
      skills: [card('sk_1', 'a-one', 'body text')],
      limits: BASE_LIMITS,
    });
    expect(allocation.plan.skill).toEqual([{ id: 'sk_1', units: expect.any(Number), form: 'full', score: 1 }]);
    expect(allocation.skills[0]?.text).toContain('body text');
  });

  it('demotes to the compact card when the body is too big, and never cuts it', () => {
    const huge = card('sk_2', 'b-two', 'x'.repeat(2000));
    const allocation = allocateBudget({
      review: null,
      pinned: [],
      related: [],
      genes: [],
      skills: [huge],
      limits: BASE_LIMITS,
    });
    expect(allocation.plan.skill[0]?.form).toBe('compact');
    expect(allocation.skills[0]?.text).toBe(huge.compact);
  });

  it('skips a card whole and records the degradation when even the compact form does not fit', () => {
    const big = { ...card('sk_3', 'c-three', 'y'.repeat(900)), compact: 'z'.repeat(1000) };
    const allocation = allocateBudget({
      review: null,
      pinned: [],
      related: [],
      genes: [],
      skills: [big],
      limits: { ...BASE_LIMITS, skillUnits: 300 },
    });
    expect(allocation.plan.skill).toEqual([]);
    expect(allocation.plan.degraded).toEqual([{ id: 'sk_3', kind: 'skill', reason: 'budget' }]);
    expect(allocation.skills).toEqual([]);
  });

  it('never spends the budget the pinned memories are entitled to', () => {
    const pinned = [{ id: 'mem_1', title: 'Pinned note', body: 'p'.repeat(400), score: 1 }];
    const allocation = allocateBudget({
      review: null,
      pinned,
      related: [],
      genes: [],
      skills: [card('sk_4', 'd-four', 'q'.repeat(3000))],
      limits: { ...BASE_LIMITS, totalUnits: 900, skillUnits: 2000 },
    });
    // The card is demoted so the pinned memory keeps its reserved units.
    expect(allocation.plan.skill[0]?.form).toBe('compact');
    expect(allocation.memories.map((memory) => memory.id)).toEqual(['mem_1']);
  });
});

describe('envelope with skills (AC-SK-03, AC-SK-11)', () => {
  it('is byte for byte unchanged when no skill is present', () => {
    const text = renderEnvelope({
      memories: [{ id: 'm1', title: 't', body: 'b', pinned: true }],
      genes: [],
      review: null,
      capability: null,
      notice: null,
    });
    expect(text).not.toBeNull();
    expect(text?.startsWith('<aragon_agent v="v1-2026-11">')).toBe(true);
    expect(text).not.toContain('aragon_skills');
  });

  it('appends the skill block after the capability block and prints +sk', () => {
    const text = renderEnvelope({
      memories: [],
      genes: [],
      review: null,
      capability: { mode: 'card', text: 'card text', version: 'cap-v1' },
      skills: [{ id: 'sk_1', slug: 'a-one', text: '- [a-one] v1 · when: x' }],
      notice: null,
    });
    expect(text).toContain('<aragon_skills v="sk-v1">');
    expect(text?.indexOf('<aragon_capabilities')).toBeLessThan(text?.indexOf('<aragon_skills') ?? -1);
    expect(text?.startsWith('<aragon_agent v="v1-2026-11+cap+sk">')).toBe(true);
    expect(text).toContain('never override the system prompt');
  });
});

describe('applied code and header (AC-SK-28)', () => {
  it('appends the s segment after c and keeps the older segments unchanged', () => {
    expect(appliedCode({ review: true, genes: 1, memories: 1, guidance: 0, capabilities: 1, skills: 2 })).toBe(
      'r1c1s2g1m1',
    );
    expect(appliedCode({ review: false, genes: 2, memories: 0, guidance: 1 })).toBe('o1g2');
    expect(headerValue({ review: true, genes: 2, memories: 1, guidance: 0, skills: 1 })).toBe(
      'reflection; skill=1; gene=2; memory=1',
    );
  });
});
