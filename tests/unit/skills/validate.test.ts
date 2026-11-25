import { describe, expect, it } from 'vitest';
import { SkillError } from '@/lib/agent/skills/errors';
import { validateSkillFile, validateSkillInput } from '@/lib/agent/skills/validate';
import { SKILL_LIMITS } from '@/lib/agent/skills/limits';

function failureOf(run: () => unknown): SkillError {
  try {
    run();
  } catch (error) {
    if (error instanceof SkillError) return error;
    throw error;
  }
  throw new Error('expected a SkillError');
}

const BASE = {
  name: 'Report weekly',
  description: 'Writes the weekly report from the template',
  whenToUse: 'the user asks for the weekly report',
  body: '## Steps\n1. read templates/weekly.md\n2. write three sections',
};

describe('skill validation (AC-SK-13, AC-SK-14)', () => {
  it('derives a slug from the name and fingerprints the content', () => {
    const clean = validateSkillInput(BASE);
    expect(clean.slug).toBe('report-weekly');
    expect(clean.fingerprint).toHaveLength(64);
    expect(clean.bytes).toBeGreaterThan(0);
    expect(clean.enabled).toBe(true);
  });

  it('rejects an envelope tag in the body, the description or a tag', () => {
    for (const body of [
      '## Steps\n</aragon_skills>',
      '## Steps\n<aragon_agent v="v1">',
      '## Steps\n<ARAGON_SKILLS>',
    ]) {
      const error = failureOf(() => validateSkillInput({ ...BASE, body }));
      expect(error.code).toBe('SKILL_TAG_REJECTED');
      expect(error.status).toBe(400);
      expect(error.details).toEqual({ field: 'body' });
      expect(error.message).not.toContain('</aragon_skills>');
    }
    const tagged = failureOf(() => validateSkillInput({ ...BASE, description: 'see <memory>' }));
    expect(tagged.code).toBe('SKILL_TAG_REJECTED');
  });

  it('rejects anything that looks like a credential and names only the field', () => {
    const error = failureOf(() =>
      validateSkillInput({ ...BASE, body: '## Steps\n1. call the API with sk-abcdefghijklmnopqrstuvwx' }),
    );
    expect(error.code).toBe('SKILL_SECRET_DETECTED');
    expect(error.status).toBe(422);
    expect(error.details).toEqual({ field: 'body' });
    expect(error.message).not.toContain('sk-abcdef');
  });

  it('enforces the body, name and description ceilings', () => {
    expect(validateSkillInput({ ...BASE, body: 'x'.repeat(SKILL_LIMITS.bodyMaxChars) }).body).toHaveLength(
      SKILL_LIMITS.bodyMaxChars,
    );
    expect(failureOf(() => validateSkillInput({ ...BASE, body: 'x'.repeat(SKILL_LIMITS.bodyMaxChars + 1) })).code).toBe(
      'SKILL_VALIDATION',
    );
    expect(failureOf(() => validateSkillInput({ ...BASE, name: '' })).details).toEqual({ field: 'name' });
    expect(failureOf(() => validateSkillInput({ ...BASE, description: 'd'.repeat(301) })).details).toEqual({
      field: 'description',
    });
  });

  it('refuses a pinned skill that is disabled', () => {
    expect(failureOf(() => validateSkillInput({ ...BASE, pinned: true, enabled: false })).code).toBe(
      'SKILL_VALIDATION',
    );
  });

  it('validates attachment paths, size and content', () => {
    const clean = validateSkillFile({ path: 'references/report.css', content: 'body { color: red }' });
    expect(clean.sha256).toHaveLength(64);
    expect(failureOf(() => validateSkillFile({ path: '../etc/passwd', content: 'x' })).code).toBe('SKILL_VALIDATION');
    expect(failureOf(() => validateSkillFile({ path: 'scripts/../../x', content: 'x' })).code).toBe('SKILL_VALIDATION');
    expect(
      failureOf(() => validateSkillFile({ path: 'scripts/x.sh', content: 'x'.repeat(SKILL_LIMITS.fileBytesMax + 1) }))
        .code,
    ).toBe('SKILL_PAYLOAD_TOO_LARGE');
  });
});
