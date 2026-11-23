/**
 * AC-127: the README says the same thing the code does.
 *
 * Four assertions, each of which was a real defect in an earlier draft: the section title
 * still said "我的 Agent", six sentences still used the old name, the directory tree still
 * claimed `/` was a redirect with no `page.tsx` behind it, and nothing documented that the
 * site root changed behaviour at all.
 */

import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const readme = fs.readFileSync(path.join(process.cwd(), 'README.md'), 'utf8');

describe('AC-127: README', () => {
  it('titles the member page section RSI进化', () => {
    expect(readme).toContain('RSI进化（反思 / 基因 / 记忆）');
    expect(readme).not.toMatch(/^## 17\. Agent/m);
  });

  it('no longer calls the feature 我的 Agent anywhere', () => {
    const offenders = readme
      .split('\n')
      .map((line, index) => ({ line, number: index + 1 }))
      .filter(({ line }) => /我的\s*Agent/.test(line));
    expect(offenders.map(({ number }) => number)).toEqual([]);
  });

  it('no longer claims the site root is a redirect with no page file', () => {
    expect(readme).not.toContain('没有 page.tsx');
    expect(readme).not.toContain('`/` → `/console` 由 next.config.ts 重定向');
  });

  it('documents the landing page and the behaviour change of GET /', () => {
    expect(readme).toMatch(/^## 19\. /m);
    const section = readme.slice(readme.indexOf('\n## 19. '));
    expect(section).toContain('src/app/page.tsx');
    expect(section).toContain('307');
    expect(section).toContain('public/landing/');
  });
});
