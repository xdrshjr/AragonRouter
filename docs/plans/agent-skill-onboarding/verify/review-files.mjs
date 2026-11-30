import { readFileSync, existsSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import assert from 'node:assert/strict';

const directory = 'docs/plans/agent-skill-onboarding';
const plan = readFileSync(directory + '/spec.md', 'utf8');
const planned = [...plan.matchAll(/^\| \d+ \| [^|]+ \| `([^`]+)`/gm)]
  .map((match) => match[1]);
const documentation = ['spec.md', 'review.md', 'verification.md', 'blackboard-fallback.json',
  'verify/results.md'].map((path) => directory + '/' + path);
const expected = [...planned, ...documentation].sort();
const git = (args) => execFileSync('git', args, { encoding: 'utf8', windowsHide: true });
const lines = (output) => output.trim().split(/\r?\n/).filter(Boolean).sort();
assert.equal(new Set(expected).size, expected.length);
assert.equal(planned.length, 74);
for (const path of expected) assert.ok(existsSync(path), 'Missing planned file: ' + path);
const changed = new Set(lines(git(process.argv.includes('--committed')
  ? ['diff-tree', '--no-commit-id', '--name-only', '-r', 'HEAD']
  : ['diff', '--name-only'])));
const untracked = new Set(lines(git(['ls-files', '--others', '--exclude-standard'])));
for (const path of planned) {
  assert.ok(changed.has(path) || untracked.has(path)
    || lines(git(['diff', '--cached', '--name-only'])).includes(path),
  'Planned path was not implemented: ' + path);
}
assert.deepEqual([...changed].filter((path) => !expected.includes(path)), []);
assert.equal(expected.some((path) => /(?:^|\/)(?:\.agentmesh|\.next|deploy)(?:\/|$)/
  .test(path)), false);
const report = { planned: planned.length, expected: expected.length,
  missing: expected.filter((path) => !existsSync(path)), paths: expected };
writeFileSync(directory + '/verify/review-file-coverage.json', JSON.stringify(report, null, 2));
if (process.argv.includes('--stage')) {
  assert.deepEqual(lines(git(['diff', '--cached', '--name-only']))
    .filter((path) => !expected.includes(path)), [], 'Index contains an unrelated path');
  for (const path of expected) git(['add',
    ...(['.claude-index/config.md', '.claude-index/index.md'].includes(path) ? ['-f'] : []),
    '--', path]);
  assert.deepEqual(lines(git(['diff', '--cached', '--name-only'])), expected);
  git(['diff', '--cached', '--check']);
}
if (process.argv.includes('--committed')) {
  assert.deepEqual(lines(git(['diff-tree', '--no-commit-id', '--name-only', '-r', 'HEAD'])),
    expected);
  assert.equal(git(['diff', '--name-only']).trim(), '');
  assert.equal(git(['diff', '--cached', '--name-only']).trim(), '');
  assert.equal(expected.filter((path) => untracked.has(path)).length, 0);
}
console.log({ planned: report.planned, expected: report.expected, missing: report.missing });
