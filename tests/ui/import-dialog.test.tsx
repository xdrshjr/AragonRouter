/**
 * `.txt` import: the three-step flow (Choose -> Review -> Done), the dry-run report and the
 * promise that matters most - closing the dialog drops the plaintext key list.
 */

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import {
  INITIAL_IMPORT_STATE,
  countWillImport,
  labelPrefixPayload,
  reduceImport,
  type ImportAction,
  type ImportState,
} from '@/components/console/providers/import-dialog-state';
import {
  ChooseStep,
  DoneStep,
  InvalidLines,
  ReportStats,
  ReviewStep,
} from '@/components/console/providers/ImportSteps';
import { IMPORT_HINT, IMPORT_PRIVACY_NOTE } from '@/components/console/credential-copy';
import type { ImportReport } from '@/components/console/types';

const SRC = fileURLToPath(new URL('../../src/', import.meta.url));
const SECRET_A = 'sk-test-aaaaaaaaaaaaaaaa';
const SECRET_B = 'sk-test-bbbbbbbbbbbbbbbb';

function run(actions: ImportAction[], from: ImportState = INITIAL_IMPORT_STATE): ImportState {
  return actions.reduce(reduceImport, from);
}

function report(overrides: Partial<ImportReport> = {}): ImportReport {
  return {
    dryRun: true,
    totalLines: 9,
    blankLines: 1,
    commentLines: 1,
    candidates: 5,
    imported: 3,
    duplicateInFile: 1,
    alreadyInPool: 2,
    invalid: [
      { line: 4, reason: 'contains whitespace' },
      { line: 7, reason: 'shorter than 8 characters' },
    ],
    invalidTotal: 2,
    credentialIds: [],
    duplicates: [],
    duplicatesTotal: 0,
    ...overrides,
  };
}

describe('import flow state', () => {
  it('starts on Choose with nothing in memory and keys enabled', () => {
    expect(INITIAL_IMPORT_STATE).toMatchObject({
      step: 'choose',
      text: '',
      fileName: null,
      report: null,
      error: null,
      enableImported: true,
    });
  });

  it('walks Choose -> Review -> Done and drops the text once the import succeeded', () => {
    let state = run([{ type: 'text-changed', text: `${SECRET_A}\n${SECRET_B}` }]);
    expect(state.text).toContain(SECRET_A);
    state = run([{ type: 'reviewed', report: report() }], state);
    expect(state).toMatchObject({ step: 'review', error: null });
    expect(state.text).toContain(SECRET_B);
    state = run([{ type: 'imported', report: report({ dryRun: false, credentialIds: ['a', 'b'] }) }], state);
    expect(state.step).toBe('done');
    expect(state.text).toBe('');
    expect(state.fileName).toBeNull();
    expect(JSON.stringify(state)).not.toContain(SECRET_A);
  });

  it('forgets the plaintext when the dialog closes, from any step', () => {
    for (const actions of [
      [{ type: 'text-changed', text: SECRET_A }],
      [{ type: 'file-read', text: SECRET_A, fileName: 'keys.txt' }],
      [{ type: 'text-changed', text: SECRET_A }, { type: 'reviewed', report: report() }],
    ] as ImportAction[][]) {
      const open = run(actions);
      expect(open.text).toContain(SECRET_A);
      const closed = reduceImport(open, { type: 'closed' });
      expect(closed).toEqual(INITIAL_IMPORT_STATE);
      expect(JSON.stringify(closed)).not.toContain(SECRET_A);
    }
  });

  it('the dialog resets the state whenever it is not open', () => {
    const source = readFileSync(join(SRC, 'components/console/providers/ImportKeysDialog.tsx'), 'utf8');
    expect(source).toMatch(/if \(!open\) dispatch\(\{ type: 'closed' \}\)/);
  });

  it('typing replaces a loaded file name; a file replaces typed text', () => {
    const typed = run([{ type: 'file-read', text: SECRET_A, fileName: 'keys.txt' }, { type: 'text-changed', text: 'edited' }]);
    expect(typed).toMatchObject({ text: 'edited', fileName: null });
    const filed = run([{ type: 'text-changed', text: 'typed' }, { type: 'file-read', text: SECRET_B, fileName: 'k.txt' }]);
    expect(filed).toMatchObject({ text: SECRET_B, fileName: 'k.txt' });
  });

  it('keeps the step on a refused file or a failed request and shows the reason', () => {
    const rejected = run([{ type: 'rejected', error: 'That file is empty.' }]);
    expect(rejected).toMatchObject({ step: 'choose', error: 'That file is empty.' });
    const failed = run([{ type: 'reviewed', report: report() }, { type: 'failed', error: 'boom' }]);
    expect(failed).toMatchObject({ step: 'review', error: 'boom' });
  });

  it('goes back to Choose without losing the text, and records the two options', () => {
    const back = run([
      { type: 'text-changed', text: SECRET_A },
      { type: 'reviewed', report: report() },
      { type: 'prefix-changed', labelPrefix: 'Team' },
      { type: 'enable-changed', enableImported: false },
      { type: 'back' },
    ]);
    expect(back).toMatchObject({ step: 'choose', report: null, labelPrefix: 'Team', enableImported: false });
    expect(back.text).toBe(SECRET_A);
  });

  it('sends a blank label prefix as "use the default"', () => {
    expect(labelPrefixPayload('   ')).toBeUndefined();
    expect(labelPrefixPayload('  Team ')).toBe('Team');
  });

  it('counts what will be imported from the report, dry run or not', () => {
    expect(countWillImport(report())).toBe(3);
    expect(countWillImport(report({ dryRun: false, imported: 4 }))).toBe(4);
  });
});

const NOOP = (): void => {};

function renderChoose(text: string, overrides: Partial<Parameters<typeof ChooseStep>[0]> = {}): string {
  return renderToStaticMarkup(
    <ChooseStep
      text={text}
      fileName={null}
      poolSize={0}
      error={null}
      disabled={false}
      onTextChange={NOOP}
      onFile={NOOP}
      {...overrides}
    />,
  );
}

describe('Choose step', () => {
  it('offers a file picker, a paste area and says how the list is read and kept', () => {
    const html = renderChoose('');
    expect(html).toContain('Drop a .txt file here');
    expect(html).toContain('choose a file');
    expect(html).toContain('type="file"');
    expect(html).toContain('accept=".txt,text/plain"');
    expect(html).toContain('aria-label="Key list file"');
    expect(html).toContain('Or paste the list');
    expect(html).toContain(IMPORT_HINT);
    expect(html).toContain('One key per line. Blank lines and lines starting with # are ignored.');
    expect(html).toContain(IMPORT_PRIVACY_NOTE.slice(0, 40));
    expect(html).not.toContain('found');
  });

  it('previews what was understood, without echoing any line', () => {
    const html = renderChoose(`# keys\n${SECRET_A}\nBearer ${SECRET_B}\n${SECRET_A}\n`);
    expect(html).toContain('1 key');
    expect(html).toContain('found, 1 invalid, 1 repeated in the file');
    // The pasted text is the textarea's own value; the preview adds none of it.
    const preview = html.slice(html.indexOf('aria-live="polite"'));
    expect(preview).not.toContain(SECRET_A);
    expect(preview).not.toContain(SECRET_B);
  });

  it('warns when the list is over the per-import or per-pool limit', () => {
    const big = Array.from({ length: 1001 }, (_unused, i) => `sk-bulk-${String(i).padStart(12, '0')}`).join('\n');
    expect(renderChoose(big)).toContain('at most 1000 keys');
    const some = Array.from({ length: 10 }, (_unused, i) => `sk-some-${String(i).padStart(12, '0')}`).join('\n');
    expect(renderChoose(some, { poolSize: 1995 })).toContain('at most 2000 keys');
  });

  it('shows the loaded file name and disables the controls while busy', () => {
    const html = renderChoose(SECRET_A, { fileName: 'keys.txt', disabled: true });
    expect(html).toContain('keys.txt');
    expect(html).toContain('disabled=""');
  });

  it('shows a refusal as an alert', () => {
    expect(renderChoose('', { error: 'That file is empty.' })).toContain('role="alert"');
  });
});

describe('Review step', () => {
  function renderReview(overrides: Partial<Parameters<typeof ReviewStep>[0]> = {}): string {
    return renderToStaticMarkup(
      <ReviewStep
        report={report()}
        labelPrefix=""
        enableImported
        error={null}
        disabled={false}
        onPrefixChange={NOOP}
        onEnableChange={NOOP}
        {...overrides}
      />,
    );
  }

  it('renders the dry-run counters from the gateway', () => {
    const html = renderReview();
    for (const [label, value] of [
      ['Total lines', '9'],
      ['Will import', '3'],
      ['Repeated in file', '1'],
      ['Already in pool', '2'],
      ['Invalid', '2'],
      ['Blank or comment', '2'],
    ]) {
      expect(html).toMatch(new RegExp(`${label}</dt><dd[^>]*>${value}<`));
    }
  });

  it('lists the rejected lines by number and reason, and counts the ones not listed', () => {
    const html = renderReview({ report: report({ invalidTotal: 120 }) });
    expect(html).toContain('Line 4');
    expect(html).toContain('contains whitespace');
    expect(html).toContain('Line 7');
    expect(html).toContain('and 118 more');
  });

  it('lets the label prefix and the enable switch be changed', () => {
    const html = renderReview({ labelPrefix: 'Team' });
    expect(html).toContain('Label prefix');
    expect(html).toContain('value="Team"');
    expect(html).toContain('maxLength="32"');
    expect(html).toContain('“Team 1”');
    expect(html).toContain('role="switch"');
    expect(html).toContain('aria-checked="true"');
    expect(html).toContain('Imported keys join the rotation at once');
    expect(renderReview({ enableImported: false })).toContain('Imported keys stay switched off');
  });

  it('names the default prefix when none is typed', () => {
    expect(renderReview()).toContain('“Key 1”');
  });
});

describe('Done step', () => {
  it('summarises the import and the skipped lines', () => {
    const html = renderToStaticMarkup(
      <DoneStep report={report({ dryRun: false, imported: 3, credentialIds: ['a', 'b', 'c'] })} />,
    );
    expect(html).toContain('3 keys added to the pool.');
    expect(html).toContain('>Imported<');
    expect(html).toContain('Lines that will be skipped');
  });

  it('says plainly when nothing was added', () => {
    const html = renderToStaticMarkup(<DoneStep report={report({ dryRun: false, imported: 0 })} />);
    expect(html).toContain('Nothing was added');
  });

  it('renders no list at all when there is nothing to skip', () => {
    expect(renderToStaticMarkup(<InvalidLines lines={[]} total={0} />)).toBe('');
    expect(renderToStaticMarkup(<ReportStats report={report({ invalidTotal: 0, invalid: [] })} />)).toContain(
      'Invalid',
    );
  });
});
