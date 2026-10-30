'use client';

import { useCallback, useEffect, useReducer, useRef, type ReactNode } from 'react';
import { Button } from '@/components/ui/Button';
import { Modal } from '@/components/ui/Modal';
import { useAsyncAction } from '@/components/console/use-admin-query';
import { useSessionExpiryRedirect } from '@/components/console/AuthGuard';
import { importCredentials } from '@/components/console/api';
import {
  checkImportFile,
  looksLikeText,
  parseKeyLines,
} from '@/components/console/credential-import';
import { IMPORT_ENCODING_HINT, countKeys } from '@/components/console/credential-copy';
import {
  INITIAL_IMPORT_STATE,
  countWillImport,
  labelPrefixPayload,
  reduceImport,
  type ImportAction,
  type ImportState,
} from '@/components/console/providers/import-dialog-state';
import { ChooseStep, DoneStep, ReviewStep } from '@/components/console/providers/ImportSteps';
import type { ImportKeysPayload } from '@/components/console/types';

export interface ImportKeysDialogProps {
  open: boolean;
  providerId: string;
  poolSize: number;
  onClose: () => void;
  /** Called once with the ids of the freshly imported keys; the list refreshes itself. */
  onImported: (ids: readonly string[]) => void;
  /** "Test imported keys": hand the new ids to the batch tester. */
  onTestImported: (ids: readonly string[]) => void;
}

function payloadFor(state: ImportState, dryRun: boolean): ImportKeysPayload {
  const payload: ImportKeysPayload = {
    text: state.text,
    enabled: state.enableImported,
    dryRun,
  };
  if (state.format !== 'keys') payload.format = state.format;
  const prefix = labelPrefixPayload(state.labelPrefix);
  if (prefix !== undefined) payload.labelPrefix = prefix;
  return payload;
}

interface ImportFlow {
  state: ImportState;
  dispatch: (action: ImportAction) => void;
  action: ReturnType<typeof useAsyncAction>;
  readFile: (file: File) => Promise<void>;
  review: () => void;
  confirmImport: () => void;
}

/** The state machine plus the two requests (dry run, import) and the file reader. */
function useImportFlow(
  open: boolean,
  providerId: string,
  onImported: (ids: readonly string[]) => void,
): ImportFlow {
  const [state, dispatch] = useReducer(reduceImport, INITIAL_IMPORT_STATE);
  const action = useAsyncAction();
  useSessionExpiryRedirect(action.error);
  const { run } = action;

  // Closing - by any route - drops the plaintext list.
  useEffect(() => {
    if (!open) dispatch({ type: 'closed' });
  }, [open]);

  const readFile = useCallback(async (file: File) => {
    const refusal = checkImportFile(file);
    if (refusal !== null) {
      dispatch({ type: 'rejected', error: refusal });
      return;
    }
    try {
      const text = await file.text();
      if (!looksLikeText(text)) {
        dispatch({ type: 'rejected', error: IMPORT_ENCODING_HINT });
        return;
      }
      dispatch({ type: 'file-read', text, fileName: file.name });
    } catch {
      dispatch({ type: 'rejected', error: 'That file could not be read.' });
    }
  }, []);

  const review = useCallback(() => {
    void run(() => importCredentials(providerId, payloadFor(state, true))).then((report) => {
      if (report !== null) dispatch({ type: 'reviewed', report });
    });
  }, [providerId, run, state]);

  const confirmImport = useCallback(() => {
    void run(() => importCredentials(providerId, payloadFor(state, false))).then((report) => {
      if (report === null) return;
      dispatch({ type: 'imported', report });
      onImported(report.credentialIds);
    });
  }, [onImported, providerId, run, state]);

  return { state, dispatch, action, readFile, review, confirmImport };
}

interface FooterProps {
  flow: ImportFlow;
  onClose: () => void;
  onTestImported: (ids: readonly string[]) => void;
}

/** The one primary button of the current step. */
function PrimaryAction({ flow, onClose, onTestImported }: FooterProps): ReactNode {
  const { state, action } = flow;
  const { step, report } = state;
  if (step === 'choose') {
    return (
      <Button
        variant="primary"
        size="sm"
        disabled={parseKeyLines(state.text, { format: state.format }).keys.length === 0}
        loading={action.pending}
        loadingLabel="Checking"
        onClick={flow.review}
      >
        Review
      </Button>
    );
  }
  if (step === 'review') {
    const willImport = report ? countWillImport(report) : 0;
    return (
      <Button
        variant="primary"
        size="sm"
        disabled={willImport === 0}
        loading={action.pending}
        loadingLabel="Importing"
        onClick={flow.confirmImport}
      >
        Import {countKeys(willImport)}
      </Button>
    );
  }
  if (report === null || report.credentialIds.length === 0) return null;
  return (
    <Button
      variant="primary"
      size="sm"
      onClick={() => {
        onTestImported(report.credentialIds);
        onClose();
      }}
    >
      Test imported keys
    </Button>
  );
}

/** Back / Cancel / the step's primary action. */
function ImportFooter(props: FooterProps): ReactNode {
  const { flow, onClose } = props;
  const { state, action } = flow;
  return (
    <>
      {state.step === 'review' ? (
        <Button
          variant="secondary"
          size="sm"
          disabled={action.pending}
          onClick={() => {
            action.reset();
            flow.dispatch({ type: 'back' });
          }}
        >
          Back
        </Button>
      ) : null}
      <Button variant="secondary" size="sm" onClick={onClose} disabled={action.pending}>
        {state.step === 'done' ? 'Close' : 'Cancel'}
      </Button>
      <PrimaryAction {...props} />
    </>
  );
}

const STEP_DESCRIPTIONS = {
  choose: 'Add many keys at once from a text file with one key per line.',
  review: 'Review what the gateway understood before anything is saved.',
  done: 'Import finished.',
} as const;

/**
 * While the dialog is open a `.txt` dropped anywhere on the page is taken as the list:
 * the browser would otherwise navigate away to the file, losing the operator's place.
 */
function useWindowFileDrop(active: boolean, onFile: (file: File) => void): void {
  const handler = useRef(onFile);
  handler.current = onFile;
  useEffect(() => {
    if (!active) return;
    const hasFiles = (event: DragEvent): boolean =>
      event.dataTransfer?.types.includes('Files') ?? false;
    const onDragOver = (event: DragEvent): void => {
      if (hasFiles(event)) event.preventDefault();
    };
    const onDrop = (event: DragEvent): void => {
      if (!hasFiles(event)) return;
      event.preventDefault();
      const file = event.dataTransfer?.files[0];
      if (file) handler.current(file);
    };
    window.addEventListener('dragover', onDragOver);
    window.addEventListener('drop', onDrop);
    return () => {
      window.removeEventListener('dragover', onDragOver);
      window.removeEventListener('drop', onDrop);
    };
  }, [active]);
}

/**
 * Import keys from a `.txt` file or pasted text, in three steps.
 *
 * Choose shows an instant local preview; Review asks the gateway for a dry run (the
 * gateway's parse is the authority); Done reports the result and offers to test the new
 * keys. The plaintext list exists only in this dialog's state and is dropped on close.
 */
export function ImportKeysDialog(props: ImportKeysDialogProps): ReactNode {
  const flow = useImportFlow(props.open, props.providerId, props.onImported);
  const { state, dispatch, action } = flow;
  const error = action.error?.message ?? state.error;
  const { readFile } = flow;
  useWindowFileDrop(props.open && state.step === 'choose' && !action.pending, (file) => {
    void readFile(file);
  });
  const canReview = parseKeyLines(state.text, { format: state.format }).keys.length > 0;
  return (
    <Modal
      open={props.open}
      onClose={props.onClose}
      size="lg"
      title="Import keys"
      description={STEP_DESCRIPTIONS[state.step]}
      busy={action.pending}
      footer={
        <ImportFooter flow={flow} onClose={props.onClose} onTestImported={props.onTestImported} />
      }
    >
      {state.step === 'choose' ? (
        <ChooseStep
          text={state.text}
          fileName={state.fileName}
          format={state.format}
          poolSize={props.poolSize}
          error={error}
          disabled={action.pending}
          onTextChange={(text) => {
            dispatch({ type: 'text-changed', text });
          }}
          onFormatChange={(format) => {
            dispatch({ type: 'format-changed', format });
          }}
          onSubmit={() => {
            if (canReview && !action.pending) flow.review();
          }}
          onFile={(file) => {
            void flow.readFile(file);
          }}
        />
      ) : null}
      {state.step === 'review' && state.report ? (
        <ReviewStep
          report={state.report}
          labelPrefix={state.labelPrefix}
          enableImported={state.enableImported}
          error={error}
          disabled={action.pending}
          onPrefixChange={(labelPrefix) => {
            dispatch({ type: 'prefix-changed', labelPrefix });
          }}
          onEnableChange={(enableImported) => {
            dispatch({ type: 'enable-changed', enableImported });
          }}
        />
      ) : null}
      {state.step === 'done' && state.report ? <DoneStep report={state.report} /> : null}
    </Modal>
  );
}
