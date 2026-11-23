import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/** CA-INV-7 / AC-CA-17: the dependency direction is agent -> media, never the other way. */

function sourcesUnder(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sourcesUnder(path);
    return /\.(ts|tsx)$/.test(name) ? [path] : [];
  });
}

function importsOf(path: string): string[] {
  const text = readFileSync(path, 'utf8');
  return [...text.matchAll(/from\s+'(@\/[^']+)'/g)].map((match) => match[1] as string);
}

describe('capability awareness dependencies', () => {
  it('keeps lib/media free of lib/agent imports (the media plane does not know the agent layer)', () => {
    const offenders = sourcesUnder('src/lib/media').filter((path) =>
      importsOf(path).some((target) => target.startsWith('@/lib/agent')),
    );
    expect(offenders).toEqual([]);
  });

  it('lets lib/agent/capability reach only the agent layer, the media plane and the shared docs', () => {
    const allowed = ['@/lib/agent/', '@/lib/media/', '@/shared/api-docs/', '@/lib/auth', '@/lib/db', '@/lib/types', '@/lib/apikeys', '@/lib/env', '@/lib/users'];
    const offenders = sourcesUnder('src/lib/agent/capability').flatMap((path) =>
      importsOf(path)
        .filter((target) => !allowed.some((prefix) => target.startsWith(prefix)))
        .map((target) => `${path} -> ${target}`),
    );
    expect(offenders).toEqual([]);
  });

  it('keeps every new capability file inside the size limit of CLAUDE.md', () => {
    for (const path of sourcesUnder('src/lib/agent/capability')) {
      expect(readFileSync(path, 'utf8').split('\n').length, path).toBeLessThanOrEqual(1000);
    }
  });
});

describe('task intake dependencies (CA2-INV-9, AC-CA2-23)', () => {
  /** Runtime imports only: a `import type` line cannot create a cycle at run time. */
  function runtimeImportsOf(path: string): string[] {
    return readFileSync(path, 'utf8')
      .split(';')
      .map((statement) => statement.trim())
      .filter((statement) => statement.startsWith('import ') && !statement.startsWith('import type '))
      .flatMap((statement) =>
        [...statement.matchAll(/from\s+'(@\/[^']+)'/g)].map((match) => match[1] as string),
      );
  }

  it('keeps capability/intake free of reflection runtime code (reviews and triage are independent)', () => {
    const offenders = sourcesUnder('src/lib/agent/capability/intake').flatMap((path) =>
      runtimeImportsOf(path)
        .filter((target) => target.startsWith('@/lib/agent/reflection/'))
        .map((target) => `${path} -> ${target}`),
    );
    expect(offenders).toEqual([]);
  });

  it('lets pipeline.ts reach the triage only through intake/ticket', () => {
    const targets = importsOf('src/lib/agent/pipeline.ts').filter((target) =>
      target.startsWith('@/lib/agent/capability/intake/'),
    );
    expect([...new Set(targets)]).toEqual(['@/lib/agent/capability/intake/ticket']);
  });

  it('keeps every intake file inside the size limit', () => {
    for (const path of sourcesUnder('src/lib/agent/capability/intake')) {
      expect(readFileSync(path, 'utf8').split(String.fromCharCode(10)).length, path).toBeLessThanOrEqual(1000);
    }
  });
});
