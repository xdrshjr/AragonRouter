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
