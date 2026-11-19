import { describe, expect, it } from 'vitest';
import { buildAgentInstallPrompt, buildSkillInstallCommand, normalizeDocOrigin,
  SKILL_TARGETS } from '@/shared/api-docs/install-command';

describe('portable installation commands', () => {
  it('limits origins and target paths', () => {
    for (const value of ['https://a.test/?x=1', 'https://a.test/#', 'https://u:p@a.test',
      'https://a.test/a', 'https://a.test\n$(bad)', 'file:///tmp']) {
      expect(() => normalizeDocOrigin(value)).toThrow();
    }
    expect(normalizeDocOrigin('http://localhost:3210/')).toBe('http://localhost:3210');
  });
  it.each(Object.keys(SKILL_TARGETS) as (keyof typeof SKILL_TARGETS)[])(
    'supports both shells for %s without putting a key in a command', (target) => {
      const posix = buildSkillInstallCommand(target, 'posix', 'en', 'https://router.test');
      const ps = buildSkillInstallCommand(target, 'powershell', 'zh-CN', 'https://router.test');
      expect(posix).toContain('mktemp -d');
      expect(posix).toContain('"200"');
      expect(posix).not.toContain('--location');
      expect(posix.indexOf('curl ')).toBeLessThan(posix.indexOf('node '));
      expect(ps).toContain('-MaximumRedirection 0');
      expect(ps).toContain('$LASTEXITCODE');
      for (const command of [ps, posix]) {
        expect(command).toContain(`--target '${target}'`);
        expect(command).not.toContain('ARAGON_API_KEY');
      }
    });
  it('gives a non-discovering Agent complete installation instructions', () => {
    const prompt = buildAgentInstallPrompt('en', 'https://router.test');
    expect(prompt).toContain('https://router.test/api/docs/manifest?lang=en');
    expect(prompt).toContain('SHA-256');
    expect(prompt).toContain('connection.json');
    expect(prompt).toContain('ARAGON_API_KEY');
  });
});
