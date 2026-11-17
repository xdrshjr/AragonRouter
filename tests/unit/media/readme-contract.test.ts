/**
 * README §16 contract: the media chapter is a deliverable, so what it promises is read out of
 * the code that backs it. Prose that stops following the code goes red here.
 */

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { CAPABILITY_IDS, JOB_ERROR_CODES, MEDIA_ERROR_CODES } from '@/lib/media/types';
import { PROVIDER_PRESETS } from '@/lib/media/presets';

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const read = (path: string): string => readFileSync(join(ROOT, path), 'utf8').replace(/\r\n/g, '\n');

const README = read('README.md');
const ENV_EXAMPLE = read('.env.example');
const ENV_SOURCE = read('src/lib/env.ts');

function chapter16(): string {
  const start = README.indexOf('\n## 16.');
  expect(start, 'README has no chapter 16').toBeGreaterThanOrEqual(0);
  const rest = README.slice(start + 1);
  const end = rest.indexOf('\n## ', 1);
  return end === -1 ? rest : rest.slice(0, end);
}

/** The first column of the §16.7 table. */
function documentedVariables(): string[] {
  const section = chapter16();
  const start = section.indexOf('### 16.7');
  const rest = section.slice(start + 1);
  const end = rest.indexOf('\n### ', 1);
  const table = end === -1 ? rest : rest.slice(0, end);
  return [...table.matchAll(/^\| `(MEDIA_[A-Z_]+)` \|/gm)].map((match) => match[1] as string);
}

describe('README chapter 16 (AI media capabilities)', () => {
  it('is listed in the table of contents', () => {
    expect(README).toContain('| [16. AI 媒体能力](#');
  });

  it('documents exactly the 17 variables, each read by env.ts and described in .env.example', () => {
    const names = documentedVariables();
    expect(names).toHaveLength(17);
    expect(new Set(names).size).toBe(17);
    for (const name of names) {
      expect(ENV_SOURCE, `env.ts never reads ${name}`).toContain(`'${name}'`);
      expect(ENV_EXAMPLE, `.env.example has no ${name}`).toContain(name);
    }
  });

  it('names every capability, every preset and every error code', () => {
    const section = chapter16();
    for (const id of CAPABILITY_IDS) expect(section, `no mention of ${id}`).toContain(`\`${id}\``);
    for (const preset of PROVIDER_PRESETS) expect(section).toContain(`\`${preset.id}\``);
    expect(MEDIA_ERROR_CODES).toHaveLength(28);
    for (const code of MEDIA_ERROR_CODES) expect(section, `no row for ${code}`).toContain(`\`${code}\``);
    for (const code of JOB_ERROR_CODES) expect(section).toContain(`\`${code}\``);
  });

  it('tells the truth about cancelling a video and about the standby host', () => {
    const section = chapter16();
    expect(section).toContain('继续计费');
    expect(section).toContain('`MEDIA_JOBS=off`');
    expect(section).toContain('--ignore-existing');
  });
});
