import { expect, it } from 'vitest';
import { buildConnectedInstallCommand, buildConnectedAgentPrompt }
  from '@/shared/skill-install/commands';
const options = { target: 'codex' as const, shell: 'posix' as const, locale: 'en' as const,
  origin: 'https://router.example', ticket: 'a'.repeat(32)+'.'+'b'.repeat(43),
  replaceCredentials:false };
it('pipes a bounded ticket through stdin and preserves the Node exit status', () => {
  const command = buildConnectedInstallCommand(options);
  expect(command).toContain("printf '%s'");
  expect(command).toContain('--ticket-stdin --upgrade');
  expect(command).not.toContain('--replace-credentials');
  expect(command).toContain('exit $?');
  expect(buildConnectedInstallCommand({...options,shell:'powershell',replaceCredentials:true}))
    .toContain('--replace-credentials');
  expect(buildConnectedAgentPrompt(options)).toContain('doctor');
});
it('rejects invalid credentials, shell suffixes and insecure remote HTTP', () => {
  for (const override of [{ticket:'invalid'},{origin:'http://remote.example'},
    {origin:'https://router.example/?x=x'}]) {
    expect(() => buildConnectedInstallCommand({...options,...override})).toThrow();
  }
});
