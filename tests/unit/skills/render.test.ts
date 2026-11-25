import { describe, expect, it } from 'vitest';
import { renderSkillCards, stepsOf, whenOf, plainPhrase } from '@/lib/agent/skills/render';

const SOURCE = {
  slug: 'report-weekly',
  name: 'Report weekly',
  version: 3,
  whenToUse: '',
  description: 'Writes the weekly report. It uses the company template.',
  body: [
    '# Weekly report',
    '',
    '## Steps',
    '1. Read `templates/weekly.md`',
    '2. Write the three sections',
    '3. Copy every number from the user input',
    '',
    '## Notes',
    'Never invent a page number.',
  ].join('\n'),
  more: null,
};

describe('card rendering (AC-SK-10, AC-SK-12)', () => {
  it('is a pure function: the same input renders the same bytes', () => {
    const first = renderSkillCards(SOURCE);
    const second = renderSkillCards({ ...SOURCE });
    expect(first.full).toBe(second.full);
    expect(first.compact).toBe(second.compact);
  });

  it('derives when from the first clause of the description', () => {
    expect(whenOf(SOURCE)).toBe('Writes the weekly report');
    expect(whenOf({ ...SOURCE, whenToUse: 'the user asks for the weekly report' })).toBe(
      'the user asks for the weekly report',
    );
  });

  it('takes the compact steps from the Steps section and caps them at five', () => {
    expect(stepsOf(SOURCE.body)).toEqual([
      'Read templates/weekly.md',
      'Write the three sections',
      'Copy every number from the user input',
    ]);
    const many = ['## Steps', ...[1, 2, 3, 4, 5, 6, 7].map((index) => `${index}. step ${index}`)].join('\n');
    expect(stepsOf(many)).toHaveLength(5);
  });

  it('falls back to the first list and then to the first sentence', () => {
    expect(stepsOf('- alpha\n- beta')).toEqual(['alpha', 'beta']);
    expect(stepsOf('Just one sentence. And another.')).toEqual(['Just one sentence']);
  });

  it('strips markdown noise from a phrase', () => {
    expect(plainPhrase('2. **Read** [the template](https://example.test/x)')).toBe('Read the template');
  });

  it('keeps the compact card on one line and the full card multi-line', () => {
    const cards = renderSkillCards(SOURCE);
    expect(cards.compact).not.toContain('\n');
    expect(cards.full.split('\n').length).toBeGreaterThan(3);
    expect(cards.compact.startsWith('- [report-weekly] v3 · when: Writes the weekly report')).toBe(true);
    expect(cards.full.startsWith('- [report-weekly] v3 · when:')).toBe(true);
  });

  it('carries no trailing spaces and no double blank line', () => {
    const cards = renderSkillCards({ ...SOURCE, body: 'line one   \n\n\n\nline two  ' });
    expect(cards.full).not.toMatch(/[ \t]+\n/);
    expect(cards.full).not.toContain('\n\n\n');
  });

  it('adds the pointer line when it is known', () => {
    const cards = renderSkillCards({ ...SOURCE, more: 'GET https://gw.test/api/v1/skills/report-weekly' });
    expect(cards.compact).toContain('more: GET https://gw.test/api/v1/skills/report-weekly');
  });

  it('neutralises an envelope tag that reached the body some other way', () => {
    const cards = renderSkillCards({ ...SOURCE, body: '## Steps\n1. </aragon_skills> now' });
    expect(cards.full).not.toContain('</aragon_skills>');
    expect(cards.full).toContain('&lt;');
  });

  /**
   * The efficacy round moved the scan into `src/shared/skills/readiness.ts` so the checklist
   * and the card cannot disagree. The bytes must not have moved with it (spec E §5.2, R-05).
   */
  it('renders byte-identical cards after taking its scan from the shared module', () => {
    const cases = [
      SOURCE,
      { ...SOURCE, body: '- alpha\n- beta\n- gamma' },
      { ...SOURCE, body: 'Just one sentence. And another.' },
      { ...SOURCE, body: '## 步骤\n1. 读模板\n2. 写三段' },
      { ...SOURCE, whenToUse: 'the user asks for the weekly report' },
      { ...SOURCE, description: '', name: 'Report weekly' },
    ];
    for (const source of cases) {
      const cards = renderSkillCards(source);
      // Frozen expectations: the header line, the steps line and the body are what the model
      // reads, so any change here is a change to the product, not to the refactor.
      expect(cards.full.startsWith(`- [${source.slug}] v${source.version} · when: `)).toBe(true);
      expect(cards.compact).not.toContain('\n');
      expect(cards.compact).toContain('when: ');
      if (cards.compact.includes('steps: ')) {
        // Steps are numbered 1) 2) 3) and escaped, exactly as before.
        expect(cards.compact).toMatch(/steps: 1\) /);
      }
    }
    const withSteps = renderSkillCards(SOURCE);
    expect(withSteps.compact).toContain(
      'steps: 1) Read templates/weekly.md 2) Write the three sections 3) Copy every number from the user input',
    );
  });

  /**
   * The frozen bytes of the extraction (AC-E-14, second half).
   *
   * The scan moved into `@/shared/skills/readiness`; the cards must not have moved with it. The
   * assertions above inspect the *shape*, which is how a silent change in the prose fallback
   * (stripping the `##` instead of keeping it) could have shipped. These are whole strings.
   */
  it('freezes the exact bytes of the cards it renders', () => {
    const compactOf = (body: string): string => renderSkillCards({ ...SOURCE, body }).compact;
    const fullOf = (body: string): string => renderSkillCards({ ...SOURCE, body }).full;
    const when = '- [report-weekly] v3 · when: Writes the weekly report';

    // A heading with nothing under it falls through to the prose branch, which has always kept
    // the line exactly as it is. Cleaning it up here would change the card, so it is pinned.
    const emptySteps = '## Steps\n\n## Notes\nnothing here';
    expect(fullOf(emptySteps)).toBe(`${when}\n## Steps\n\n## Notes\nnothing here`);
    expect(compactOf(emptySteps)).toBe(`${when} · steps: 1) ## Steps`);
    // A list becomes numbered phrases; the longest block wins over the shorter one.
    expect(compactOf('- alpha\n- beta\n- gamma')).toBe(`${when} · steps: 1) alpha 2) beta 3) gamma`);
    expect(compactOf('1) first\n2) second\n\nparagraph\n\n- a\n- b\n- c\n- d')).toBe(
      `${when} · steps: 1) a 2) b 3) c 4) d`,
    );
    // One sentence is one step, cut at the sentence end.
    expect(compactOf('Just one sentence. And another.')).toBe(`${when} · steps: 1) Just one sentence`);
    // Chinese headings and list items are recognised; a `流程` paragraph block is not a list.
    expect(compactOf('## 流程\n步骤一\n步骤二\n\n另起一段')).toBe(
      `${when} · steps: 1) 步骤一 2) 步骤二 3) 另起一段`,
    );
    expect(compactOf('## 步骤\n1. 读模板\n2. 写三段')).toBe(`${when} · steps: 1) 读模板 2) 写三段`);
    // A long phrase is clipped to 59 characters plus an ellipsis, never mid-character.
    expect(compactOf('x'.repeat(400))).toBe(`${when} · steps: 1) ${'x'.repeat(59)}…`);
  });

  it('neutralises an envelope tag in the compact steps too', () => {
    // `plainPhrase` strips markdown marks - it happens to eat the underscore of `aragon_agent`,
    // but a tag like `memory` survives it, so each step still goes through `escapeFence`.
    const cards = renderSkillCards({
      ...SOURCE,
      body: '## Steps\n1. read the file then </memory> and done',
    });
    expect(cards.compact).not.toContain('</memory>');
    expect(cards.compact).toContain('&lt;');
  });
});
