'use client';

import { useEffect, useState, type ReactNode } from 'react';
import { Button } from '@/components/ui/Button';
import { Modal } from '@/components/ui/Modal';
import { Tabs } from '@/components/ui/Tabs';
import { useToast } from '@/components/ui/Toast';
import { addCapabilityCredentials, updateCapabilityCredential } from '@/components/console/api';
import type {
  AddCredentialsResult,
  CredentialDto,
} from '@/components/console/capability-types';
import { describeFailure } from '@/components/console/capabilities/capability-copy';
import {
  AddForm,
  LabelNoteFields,
} from '@/components/console/capabilities/CredentialFormFields';
import {
  buildAddInput,
  buildUpdatePatch,
  draftFromCredential,
  emptyAddDraft,
  validateAddDraft,
  validateEditDraft,
  type AddDraft,
  type AddMode,
  type EditDraft,
  type FormProblem,
} from '@/components/console/capabilities/credential-form';
import { useI18n } from '@/i18n/LocaleProvider';

export interface AddResultViewProps {
  result: AddCredentialsResult;
}

/**
 * What an add did, in the three counts the administrator needs (`added`, `duplicates`,
 * `invalid`), with each unusable line named by its number and reason. The lines are never
 * echoed: the server reports where a line went wrong, not what it said.
 */
export function AddResultView({ result }: AddResultViewProps): ReactNode {
  const { t } = useI18n();
  const hiddenCount = Math.max(0, result.invalidTotal - result.invalid.length);
  return (
    <div className="space-y-3" role="status" aria-live="polite">
      <p className="text-sm font-medium text-text">
        {t('capability.credential.addSummary', {
          added: result.added,
          duplicates: result.duplicates,
          invalid: result.invalidTotal,
        })}
      </p>
      {result.invalid.length > 0 ? (
        <div className="space-y-1">
          <p className="label-caps">{t('capability.credential.invalidLines')}</p>
          <ul className="max-h-40 space-y-0.5 overflow-y-auto text-xs leading-5 text-muted">
            {result.invalid.map((entry) => (
              <li key={`${entry.line}-${entry.reason}`}>
                {t('capability.credential.invalidLine', {
                  line: entry.line,
                  reason: entry.reason,
                })}
              </li>
            ))}
          </ul>
          {hiddenCount > 0 ? (
            <p className="text-xs text-muted">
              {t('capability.credential.invalidMore', { count: hiddenCount })}
            </p>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

export interface AddCredentialsDialogProps {
  open: boolean;
  providerId: string;
  onClose: () => void;
  /** Called after keys were stored, so the pool and the upstream's counters refetch. */
  onAdded: () => void;
}

interface AddFooterProps {
  hasResult: boolean;
  isSaving: boolean;
  onClose: () => void;
  onSubmit: () => void;
  onAddMore: () => void;
}

function AddFooter({
  hasResult,
  isSaving,
  onClose,
  onSubmit,
  onAddMore,
}: AddFooterProps): ReactNode {
  const { t } = useI18n();
  if (hasResult) {
    return (
      <>
        <Button variant="secondary" size="sm" onClick={onAddMore}>
          {t('capability.credential.addMore')}
        </Button>
        <Button variant="primary" size="sm" onClick={onClose}>
          {t('capability.credential.addDone')}
        </Button>
      </>
    );
  }
  return (
    <>
      <Button variant="secondary" size="sm" onClick={onClose} disabled={isSaving}>
        {t('common.actions.cancel')}
      </Button>
      <Button
        variant="primary"
        size="sm"
        loading={isSaving}
        loadingLabel={t('capability.credential.adding')}
        onClick={onSubmit}
      >
        {t('capability.credential.addSubmit')}
      </Button>
    </>
  );
}

/** The draft, its problem, the last result and the submit of the add dialog. */
function useAddForm({ open, providerId, onAdded }: AddCredentialsDialogProps) {
  const { t } = useI18n();
  const toast = useToast();
  const [draft, setDraft] = useState<AddDraft>(emptyAddDraft());
  const [result, setResult] = useState<AddCredentialsResult | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [problem, setProblem] = useState<FormProblem | null>(null);

  // Lesson L-14: closing the dialog wipes the secret, never "keeps it for next time".
  useEffect(() => {
    if (open) return;
    setDraft(emptyAddDraft());
    setResult(null);
    setFailure(null);
    setProblem(null);
  }, [open]);

  async function submit(): Promise<void> {
    const found = validateAddDraft(draft);
    setProblem(found);
    if (found !== null) return;
    setIsSaving(true);
    setFailure(null);
    try {
      const added = await addCapabilityCredentials(providerId, buildAddInput(draft));
      setDraft(emptyAddDraft(draft.mode));
      setResult(added);
      if (added.added === 0) return;
      onAdded();
      const title = t('capability.credential.added', { count: added.added });
      toast.push({ title, tone: 'success' });
    } catch (cause) {
      setFailure(describeFailure(t, cause, 'capability.credential.addFailed'));
    } finally {
      setIsSaving(false);
    }
  }

  function switchMode(mode: AddMode): void {
    setDraft(emptyAddDraft(mode));
    setProblem(null);
    setFailure(null);
  }

  return { draft, setDraft, result, setResult, failure, isSaving, problem, submit, switchMode };
}

/**
 * Add one key or paste many. The key field is wiped the moment the dialog closes, whatever
 * way it closed, and a pasted list is only ever sent to the server and counted, never shown
 * again; a successful add shows its summary (`added`, `duplicates`, `invalid`) instead of
 * closing silently.
 */
export function AddCredentialsDialog(props: AddCredentialsDialogProps): ReactNode {
  const { t } = useI18n();
  const form = useAddForm(props);
  return (
    <Modal
      open={props.open}
      onClose={props.onClose}
      title={t('capability.credential.addTitle')}
      description={t('capability.credential.addDescription')}
      size="lg"
      busy={form.isSaving}
      error={form.failure}
      footer={
        <AddFooter
          hasResult={form.result !== null}
          isSaving={form.isSaving}
          onClose={props.onClose}
          onSubmit={() => {
            void form.submit();
          }}
          onAddMore={() => {
            form.setResult(null);
          }}
        />
      }
    >
      {form.result === null ? (
        <div className="space-y-4">
          <Tabs
            label={t('capability.credential.addMode')}
            value={form.draft.mode}
            onChange={form.switchMode}
            items={[
              { value: 'single', label: t('capability.credential.modeSingle') },
              { value: 'paste', label: t('capability.credential.modePaste') },
            ]}
          />
          <AddForm
            draft={form.draft}
            problem={form.problem}
            isBusy={form.isSaving}
            onChange={form.setDraft}
          />
        </div>
      ) : (
        <AddResultView result={form.result} />
      )}
    </Modal>
  );
}

export interface EditCredentialDialogProps {
  credential: CredentialDto | null;
  providerId: string;
  onClose: () => void;
  /** Called with the saved row so the table shows it before the refetch. */
  onSaved: (credential: CredentialDto) => void;
}

/** The edit draft of one key, its problem and the `PATCH` that saves only what changed. */
function useEditForm({ credential, providerId, onClose, onSaved }: EditCredentialDialogProps) {
  const { t } = useI18n();
  const toast = useToast();
  const [draft, setDraft] = useState<EditDraft | null>(null);
  const [problem, setProblem] = useState<FormProblem | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);

  useEffect(() => {
    setDraft(credential === null ? null : draftFromCredential(credential));
    setProblem(null);
    setFailure(null);
  }, [credential]);

  async function submit(): Promise<void> {
    if (credential === null || draft === null) return;
    const found = validateEditDraft(draft);
    setProblem(found);
    if (found !== null) return;
    setIsSaving(true);
    try {
      const patch = buildUpdatePatch(credential, draft);
      const saved = await updateCapabilityCredential(providerId, credential.id, patch);
      toast.push({ title: t('capability.credential.updated'), tone: 'success' });
      onSaved(saved);
      onClose();
    } catch (cause) {
      setFailure(describeFailure(t, cause, 'capability.credential.updateFailed'));
    } finally {
      setIsSaving(false);
    }
  }

  return { draft, setDraft, problem, failure, isSaving, submit };
}

/** Edit a key's label, note, expiry and RPM limit; its secret is not part of the form. */
export function EditCredentialDialog(props: EditCredentialDialogProps): ReactNode {
  const { credential, onClose } = props;
  const { t } = useI18n();
  const form = useEditForm(props);
  const { draft } = form;
  return (
    <Modal
      open={credential !== null}
      onClose={onClose}
      title={t('capability.credential.editTitle', { label: credential?.label ?? '' })}
      description={credential?.keyHint}
      busy={form.isSaving}
      error={form.failure}
      footer={
        <>
          <Button variant="secondary" size="sm" onClick={onClose} disabled={form.isSaving}>
            {t('common.actions.cancel')}
          </Button>
          <Button
            variant="primary"
            size="sm"
            loading={form.isSaving}
            loadingLabel={t('common.state.working')}
            onClick={() => {
              void form.submit();
            }}
          >
            {t('capability.credential.save')}
          </Button>
        </>
      }
    >
      {draft === null ? null : (
        <div className="space-y-3">
          <LabelNoteFields
            fields={draft}
            problem={form.problem}
            isBusy={form.isSaving}
            onChange={(patch) => {
              form.setDraft({ ...draft, ...patch });
            }}
          />
        </div>
      )}
    </Modal>
  );
}
