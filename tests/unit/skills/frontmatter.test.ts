import { describe, expect, it } from 'vitest';
import {
  parseInlineList,
  parseYamlSubset,
  splitFrontmatter,
  buildSkillMarkdown,
  parseSkillMarkdown,
} from '@/lib/agent/skills/frontmatter';

describe('frontmatter parsing (AC-SK-15)', () => {
  it('treats a file without frontmatter as a body-only document', () => {
    const split = splitFrontmatter('# Title\n\ntext');
    expect(split.data).toBeNull();
    expect(split.body).toBe('# Title\n\ntext');
    expect(split.errors).toEqual([]);
  });

  it('reads one level of nesting, inline lists, block lists and quoted scalars', () => {
    const text = [
      '---',
      'name: "Report weekly"',
      "description: 'Writes the weekly report'",
      'tags: [writing, report]',
      'metadata:',
      '  owner: platform',
      '  version: 3',
      'allowed-tools:',
      '  - Bash',
      '  - Read',
      '# a comment line',
      '---',
      '## Steps',
      '1. read the template',
    ].join('\n');
    const split = splitFrontmatter(text);
    expect(split.data).toMatchObject({
      name: 'Report weekly',
      description: 'Writes the weekly report',
      tags: ['writing', 'report'],
      metadata: { owner: 'platform', version: '3' },
      'allowed-tools': ['Bash', 'Read'],
    });
    expect(split.body.startsWith('## Steps')).toBe(true);
    expect(split.errors).toEqual([]);
  });

  it('normalises CRLF and a BOM before parsing', () => {
    const split = splitFrontmatter('\uFEFF---\r\nname: a\r\n---\r\nbody\r\n');
    expect(split.data).toEqual({ name: 'a' });
    expect(split.body).toBe('body\n');
  });

  it('reports an unclosed block instead of inventing fields', () => {
    const split = splitFrontmatter('---\nname: a\nbody without a closing line');
    expect(split.data).toBeNull();
    expect(split.errors.length).toBe(1);
  });

  it('reports a line it cannot parse', () => {
    const parsed = parseYamlSubset(['name: a', 'this line has no colon']);
    expect(parsed.data).toEqual({ name: 'a' });
    expect(parsed.errors.length).toBe(1);
  });

  it('parses an inline list and rejects a non-list', () => {
    expect(parseInlineList('[a, "b c"]')).toEqual(['a', 'b c']);
    expect(parseInlineList('[]')).toEqual([]);
    expect(parseInlineList('plain')).toBeUndefined();
  });

  it('keeps a hash that is not a comment', () => {
    const parsed = parseYamlSubset(['url: https://example.test/page#anchor']);
    expect(parsed.data.url).toBe('https://example.test/page#anchor');
  });
});

describe('skill markdown round trip', () => {
  it('serialises deterministically and parses back to the same fields', () => {
    const markdown = buildSkillMarkdown({
      name: 'Report weekly',
      description: 'Writes the weekly report',
      whenToUse: 'the user asks for the weekly report',
      license: 'MIT',
      tags: ['writing', 'report'],
      frontmatter: { 'allowed-tools': ['Bash'] },
      body: '## Steps\n1. read the template\n2. write three sections\n',
    });
    const first = buildSkillMarkdown({
      name: 'Report weekly',
      description: 'Writes the weekly report',
      whenToUse: 'the user asks for the weekly report',
      license: 'MIT',
      tags: ['writing', 'report'],
      frontmatter: { 'allowed-tools': ['Bash'] },
      body: '## Steps\n1. read the template\n2. write three sections\n',
    });
    expect(markdown).toBe(first);
    const parsed = parseSkillMarkdown(markdown, 'report-weekly.md');
    expect(parsed.draft.name).toBe('Report weekly');
    expect(parsed.draft.whenToUse).toBe('the user asks for the weekly report');
    expect(parsed.draft.slug).toBe('report-weekly');
    expect(parsed.draft.body).toContain('read the template');
    expect(parsed.warnings).toEqual([]);
  });

  it('warns when a hand-written file has no frontmatter or steps', () => {
    const parsed = parseSkillMarkdown('just prose, no steps section', 'my-skill.md');
    expect(parsed.draft.name).toBe('my skill');
    expect(parsed.warnings.length).toBeGreaterThanOrEqual(2);
  });
});
