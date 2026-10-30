import type { ImportFormat, ImportReport } from '@/components/console/types';

/**
 * State machine of the three-step import dialog (Choose -> Review -> Done).
 *
 * Pure, so the rule that matters most is testable on its own: closing the dialog drops
 * the pasted or uploaded text. The text is plaintext key material; it lives in this state
 * and nowhere else (no storage, no URL, no log), and `closed` returns to the empty state.
 */

export type ImportStep = 'choose' | 'review' | 'done';

export interface ImportState {
  step: ImportStep;
  /** Plaintext key list. Cleared on close and after a successful import. */
  text: string;
  fileName: string | null;
  labelPrefix: string;
  enableImported: boolean;
  /** How a line is read: a bare key, or `key,label`. Reset to `keys` on close. */
  format: ImportFormat;
  /** Dry-run report in `review`, final report in `done`. */
  report: ImportReport | null;
  /** Problem with the file or the request, shown inline. */
  error: string | null;
}

export const INITIAL_IMPORT_STATE: ImportState = {
  step: 'choose',
  text: '',
  fileName: null,
  labelPrefix: '',
  enableImported: true,
  format: 'keys',
  report: null,
  error: null,
};

export type ImportAction =
  | { type: 'text-changed'; text: string }
  | { type: 'file-read'; text: string; fileName: string }
  | { type: 'rejected'; error: string }
  | { type: 'reviewed'; report: ImportReport }
  | { type: 'prefix-changed'; labelPrefix: string }
  | { type: 'enable-changed'; enableImported: boolean }
  | { type: 'format-changed'; format: ImportFormat }
  | { type: 'imported'; report: ImportReport }
  | { type: 'failed'; error: string }
  | { type: 'back' }
  | { type: 'closed' };

export function reduceImport(state: ImportState, action: ImportAction): ImportState {
  switch (action.type) {
    case 'text-changed':
      return { ...state, text: action.text, fileName: null, error: null };
    case 'file-read':
      return { ...state, text: action.text, fileName: action.fileName, error: null };
    case 'rejected':
    case 'failed':
      return { ...state, error: action.error };
    case 'reviewed':
      return { ...state, step: 'review', report: action.report, error: null };
    case 'prefix-changed':
      return { ...state, labelPrefix: action.labelPrefix };
    case 'enable-changed':
      return { ...state, enableImported: action.enableImported };
    case 'format-changed':
      return { ...state, format: action.format };
    case 'imported':
      return {
        ...state,
        step: 'done',
        text: '',
        fileName: null,
        report: action.report,
        error: null,
      };
    case 'back':
      return { ...state, step: 'choose', report: null, error: null };
    case 'closed':
      return INITIAL_IMPORT_STATE;
  }
}

/**
 * Keys the import adds. A dry run reports the same figure (`imported` is what *would* be
 * added: valid, unique and not yet in the pool), so the Review step and the result agree.
 */
export function countWillImport(report: ImportReport): number {
  return report.imported;
}

/** The label prefix to send: blank means "let the gateway use its default". */
export function labelPrefixPayload(labelPrefix: string): string | undefined {
  const trimmed = labelPrefix.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}
