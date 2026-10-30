import { describe, expect, it } from 'vitest';
// @ts-expect-error - plain ESM script outside the TypeScript program
import * as seed from '../../../scripts/seed-credential-demo.mjs';

const ENV = { SEED_ADMIN_PASSWORD: 'x-admin-password' };
const GOOD = ['--base', 'http://127.0.0.1:3000', '--stub', 'http://127.0.0.1:4000', '--yes'];

function exitCodeOf(argv: string[], env: Record<string, string | undefined> = ENV): number {
  try {
    seed.validateOptions(seed.parseArgs(argv), env);
    return 0;
  } catch (error) {
    return (error as { exitCode: number }).exitCode;
  }
}

describe('seed-credential-demo guards', () => {
  it('accepts a loopback target with --yes and a password in the environment', () => {
    expect(exitCodeOf(GOOD)).toBe(0);
    expect(exitCodeOf(['--base', 'http://localhost:3000', ...GOOD.slice(2)])).toBe(0);
  });

  it('refuses a remote target unless --allow-remote is given', () => {
    const remote = ['--base', 'https://router.example.com', ...GOOD.slice(2)];
    expect(exitCodeOf(remote)).toBe(2);
    expect(exitCodeOf([...remote, '--allow-remote'])).toBe(0);
  });

  it('refuses without --yes, without the password variable, and with a password argument', () => {
    expect(exitCodeOf(GOOD.filter((arg) => arg !== '--yes'))).toBe(2);
    expect(exitCodeOf(GOOD, {})).toBe(2);
    expect(exitCodeOf([...GOOD, '--password', 'secret'])).toBe(2);
    expect(exitCodeOf([...GOOD, '--password=secret'])).toBe(2);
  });

  it('refuses missing targets, unknown flags and silly key counts', () => {
    expect(exitCodeOf(['--yes'])).toBe(2);
    expect(exitCodeOf([...GOOD, '--wat'])).toBe(2);
    expect(exitCodeOf([...GOOD, '--keys', '5'])).toBe(2);
    expect(exitCodeOf([...GOOD, '--keys', '99999'])).toBe(2);
    expect(exitCodeOf([...GOOD, '--keys', 'abc'])).toBe(2);
  });
});

describe('buildDemoKeys', () => {
  it('builds the requested count of distinct fake keys with the documented mix', () => {
    const keys: string[] = seed.buildDemoKeys(300);
    expect(keys).toHaveLength(300);
    expect(new Set(keys).size).toBe(300);
    expect(keys.every((key) => key.startsWith('stub-'))).toBe(true);
    const count = (prefix: string) => keys.filter((key) => key.startsWith(prefix)).length;
    expect(count('stub-rate-limited-')).toBe(30);
    expect(count('stub-invalid-')).toBe(30);
    expect(count('stub-exhausted-')).toBe(15);
    expect(count('stub-slow-')).toBe(15);
    expect(count('stub-model-denied-')).toBe(15);
    expect(count('stub-ok-')).toBe(195);
  });

  it('never prints a password or key when refusing', async () => {
    const lines: string[] = [];
    const original = console.error;
    console.error = (line: string) => lines.push(String(line));
    try {
      const code = await seed.main([...GOOD, '--password', 'hunter22'], ENV, () => undefined);
      expect(code).toBe(2);
    } finally {
      console.error = original;
    }
    expect(lines.join('\n')).not.toContain('hunter22');
    expect(lines.join('\n')).not.toContain(ENV.SEED_ADMIN_PASSWORD);
  });
});
