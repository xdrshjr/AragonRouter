/**
 * synthetic-from-public-docs
 *
 * These samples are written from what the clients' public documentation says about the
 * wrapper tags they put around a user message. They are NOT captured traffic (spec P2-7,
 * review condition 2 stays open): replace or add real samples, scrubbed of keys and personal
 * data, as soon as a real client is available.
 */
export interface EnvelopeGolden {
  name: string;
  input: string;
  expected: string;
}

export const ENVELOPE_GOLDEN: readonly EnvelopeGolden[] = [
  {
    name: 'a user-text wrapper keeps the typed text',
    input: '<user_query>fix the bug</user_query>',
    expected: 'fix the bug',
  },
  {
    name: 'a task wrapper with attributes keeps the typed text',
    input: '<task id="1">refactor the parser</task>',
    expected: 'refactor the parser',
  },
  {
    name: 'a context block is dropped and the text after it is kept',
    input: '<environment_context>cwd: /repo shell: bash</environment_context>fix it',
    expected: 'fix it',
  },
  {
    name: 'a wrapper around a context block keeps only the typed text',
    input:
      '<user_query><attached_files>a.ts b.ts</attached_files>\nwhy does it fail?</user_query>',
    expected: 'why does it fail?',
  },
  {
    name: 'the nine original tags still go (case-insensitive, with attributes)',
    input:
      'a <system-reminder>x</system-reminder> b <IDE_SELECTION x="1">c</IDE_SELECTION> d ' +
      '<command-name>/x</command-name> e',
    expected: 'a b d e',
  },
  {
    name: 'an unlisted tag is left alone',
    input: 'a <unknown-tag>b</unknown-tag>',
    expected: 'a <unknown-tag>b</unknown-tag>',
  },
  {
    name: 'a self-closing envelope tag is dropped',
    input: 'hello <open_files/> world',
    expected: 'hello world',
  },
  {
    name: 'an unclosed envelope tag is not removed',
    input: 'keep <git_status> this',
    expected: 'keep <git_status> this',
  },
  {
    name: 'text without any tag is returned as is, whitespace collapsed',
    input: 'plain   text\n\nwith  gaps',
    expected: 'plain text with gaps',
  },
];
