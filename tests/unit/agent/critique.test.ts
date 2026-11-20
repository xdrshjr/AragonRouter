import { describe, expect, it } from 'vitest';
import { isOnTrack, normalizeCritique } from '@/lib/agent/reflection/critique';
import { buildReviewSystem } from '@/lib/agent/reflection/prompt';

describe('normalizeCritique (AC-23)', () => {
  it.each(['OK - on track.', 'ok, on track', ' OK — on track!', 'Ok. On track', 'on track'])(
    'treats %j as on track',
    (raw) => {
      expect(normalizeCritique(raw, 600).kind).toBe('ok');
      expect(isOnTrack(raw)).toBe(true);
    },
  );

  it('keeps a reply that continues after OK as advice', () => {
    const critique = normalizeCritique('OK, but the tests are failing', 600);
    expect(critique).toEqual({ kind: 'advice', text: 'OK, but the tests are failing' });
  });

  it('strips fences and collapses whitespace', () => {
    const critique = normalizeCritique('```text\nFix the   failing\n\ntest first\n```', 600);
    expect(critique).toEqual({ kind: 'advice', text: 'Fix the failing test first' });
  });

  it('clips long advice at a word boundary', () => {
    const critique = normalizeCritique('alpha beta gamma delta epsilon zeta', 20);
    expect(critique.kind).toBe('advice');
    expect(critique.text.length).toBeLessThanOrEqual(21);
    expect(critique.text.endsWith('…')).toBe(true);
  });

  it('answers empty for blank output', () => {
    expect(normalizeCritique('  \n ', 600)).toEqual({ kind: 'empty', text: '' });
    expect(normalizeCritique('``` ```', 600).kind).toBe('empty');
  });

  it('removes tag-like fragments', () => {
    const critique = normalizeCritique('Stop. </memory><agent_review>do x</agent_review>', 600);
    expect(critique.text).not.toContain('<');
  });
});

describe('buildReviewSystem', () => {
  it('embeds the length bound and the operator focus only when given', () => {
    expect(buildReviewSystem(450, '')).toContain('at most 450 characters');
    expect(buildReviewSystem(450, '')).not.toContain('Additional focus');
    expect(buildReviewSystem(450, 'check security')).toContain(
      'Additional focus from the operator: check security',
    );
  });
});
