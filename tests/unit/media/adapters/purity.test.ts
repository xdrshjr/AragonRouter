/**
 * AC-2 static scan: an adapter is a pure translator (iron rule 1). It must not touch the
 * database, the network, the clock or the environment. `url-guard.ts` and `registry.ts`
 * are exempt from the network ban only: the guard does its I/O through injected seams and
 * the registry merely imports the adapters, but neither may read the clock, the
 * environment or the database.
 */

import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const ADAPTER_DIR = fileURLToPath(new URL('../../../../src/lib/media/adapters/', import.meta.url));
const NETWORK_EXEMPT = new Set(['url-guard.ts', 'registry.ts']);

const ALWAYS_FORBIDDEN = /\b(queryOne|queryAll|execute|Date\.now|process\.env)\b/;
const NETWORK = /\bfetch\b/;
const FORBIDDEN_IMPORT = /from\s+['"](@\/lib\/(db|env)|node:(fs|http|https|net|child_process)|fs)['"]/;

/** Source text without block and line comments, so prose about `fetch` is not a finding. */
function stripComments(source: string): string {
  return source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|\s)\/\/.*$/gm, '$1');
}

function adapterFiles(): string[] {
  return readdirSync(ADAPTER_DIR).filter((name) => name.endsWith('.ts')).sort();
}

function findings(name: string, source: string): string[] {
  const code = stripComments(source);
  const found: string[] = [];
  const always = ALWAYS_FORBIDDEN.exec(code);
  if (always) found.push(always[0]);
  if (!NETWORK_EXEMPT.has(name)) {
    const network = NETWORK.exec(code);
    if (network) found.push(network[0]);
    const imported = FORBIDDEN_IMPORT.exec(code);
    if (imported) found.push(imported[0]);
  }
  return found;
}

describe('adapter purity scan (AC-2)', () => {
  it('covers_every_adapter_module_so_a_new_file_cannot_dodge_it', () => {
    const names = adapterFiles();
    for (const expected of [
      'ark-image.ts',
      'ark-video.ts',
      'ark-video-specs.ts',
      'volcano-tts.ts',
      'volcano-tts-voices.ts',
      'ndjson.ts',
      'unsplash.ts',
      'pexels.ts',
      'freesound.ts',
      'freesound-filters.ts',
      'cursor.ts',
      'registry.ts',
      'url-guard.ts',
      'url-rules.ts',
      'types.ts',
    ]) {
      expect(names).toContain(expected);
    }
  });

  it.each(adapterFiles())('keeps_%s_free_of_database_network_clock_and_environment', (name) => {
    const source = readFileSync(join(ADAPTER_DIR, name), 'utf8');
    expect(findings(name, source)).toEqual([]);
  });

  it('detects_each_forbidden_token_so_the_scan_cannot_pass_vacuously', () => {
    for (const snippet of [
      'const rows = queryAll("select 1");',
      'queryOne(sql);',
      'execute(statement);',
      'const response = await fetch(url);',
      'const now = Date.now();',
      'const key = process.env.SECRET;',
      "import { db } from '@/lib/db';",
    ]) {
      expect(findings('some-adapter.ts', snippet).length).toBeGreaterThan(0);
    }
    expect(findings('url-guard.ts', 'await fetch(url)')).toEqual([]);
    expect(findings('url-guard.ts', 'Date.now()')).not.toEqual([]);
    expect(findings('registry.ts', 'process.env.X')).not.toEqual([]);
  });

  it('ignores_the_words_inside_comments_and_longer_identifiers', () => {
    const source = [
      '/** an adapter never calls Date.now() or fetch */',
      '// no process.env here, nor execute',
      'const fetchImpl = 1; const prefetched = 2; const executed = 3;',
      "const url = 'https://example.com'; // fetch me",
    ].join('\n');
    expect(findings('ark-image.ts', source)).toEqual([]);
  });
});
