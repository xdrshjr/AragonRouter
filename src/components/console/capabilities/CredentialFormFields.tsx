'use client';

import type { ReactNode } from 'react';
import { Field, Input, Textarea } from '@/components/ui/Input';
import { countKeyLines } from '@/components/console/capabilities/capability-state';
import { FORM_PROBLEM_KEYS } from '@/components/console/capabilities/capability-copy';
import {
  POOL_CAPACITY,
  type AddDraft,
  type EditDraft,
  type FormProblem,
} from '@/components/console/capabilities/credential-form';
import { useI18n } from '@/i18n/LocaleProvider';

interface FieldsProps {
  fields: EditDraft;
  errorFor: (matches: readonly FormProblem[]) => string | null;
  isBusy: boolean;
  onChange: (patch: Partial<EditDraft>) => void;
}

/** Expiry date and RPM limit: the optional numbers of a key. */
function ExpiryRpmFields({ fields, errorFor, isBusy, onChange }: FieldsProps): ReactNode {
  const { t } = useI18n();
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      <Field
        label={t('capability.credential.expiresField')}
        hint={t('capability.credential.expiresHint')}
        error={errorFor(['expiryInvalid'])}
      >
        <Input
          type="date"
          value={fields.expiresOn}
          disabled={isBusy}
          onChange={(event) => {
            onChange({ expiresOn: event.target.value });
          }}
        />
      </Field>
      <Field
        label={t('capability.credential.rpmField')}
        hint={t('capability.credential.rpmHint')}
        error={errorFor(['rpmInvalid'])}
      >
        <Input
          inputMode="numeric"
          value={fields.rpmLimit}
          disabled={isBusy}
          onChange={(event) => {
            onChange({ rpmLimit: event.target.value });
          }}
        />
      </Field>
    </div>
  );
}

interface LabelNoteFieldsProps {
  fields: EditDraft;
  problem: FormProblem | null;
  isBusy: boolean;
  onChange: (patch: Partial<EditDraft>) => void;
}

/** Label, note, expiry and RPM: the fields an add form and an edit form share. */
export function LabelNoteFields({
  fields,
  problem,
  isBusy,
  onChange,
}: LabelNoteFieldsProps): ReactNode {
  const { t } = useI18n();
  const errorFor = (matches: readonly FormProblem[]): string | null =>
    problem !== null && matches.includes(problem) ? t(FORM_PROBLEM_KEYS[problem]) : null;
  return (
    <>
      <Field
        label={t('capability.credential.labelField')}
        error={errorFor(['labelRequired', 'labelTooLong'])}
      >
        <Input
          value={fields.label}
          disabled={isBusy}
          onChange={(event) => {
            onChange({ label: event.target.value });
          }}
        />
      </Field>
      <Field label={t('capability.credential.noteField')} error={errorFor(['noteTooLong'])}>
        <Input
          value={fields.note}
          disabled={isBusy}
          onChange={(event) => {
            onChange({ note: event.target.value });
          }}
        />
      </Field>
      <ExpiryRpmFields fields={fields} errorFor={errorFor} isBusy={isBusy} onChange={onChange} />
    </>
  );
}

export interface AddFormProps {
  draft: AddDraft;
  problem: FormProblem | null;
  isBusy: boolean;
  onChange: (draft: AddDraft) => void;
}

function PasteFields({ draft, problem, isBusy, onChange }: AddFormProps): ReactNode {
  const { t } = useI18n();
  return (
    <div className="space-y-3">
      <Field
        label={t('capability.credential.pasteLabel')}
        hint={t('capability.credential.pasteHint', { max: POOL_CAPACITY })}
        error={problem === null ? null : t(FORM_PROBLEM_KEYS[problem])}
      >
        {({ id, describedBy }) => (
          <Textarea
            id={id}
            aria-describedby={describedBy}
            rows={6}
            value={draft.pasted}
            disabled={isBusy}
            spellCheck={false}
            autoComplete="off"
            className="mono text-xs"
            onChange={(event) => {
              onChange({ ...draft, pasted: event.target.value });
            }}
          />
        )}
      </Field>
      <p className="text-xs text-muted" aria-live="polite">
        {t('capability.credential.pasteCount', { count: countKeyLines(draft.pasted) })}
      </p>
      <Field
        label={t('capability.credential.labelPrefix')}
        hint={t('capability.credential.labelPrefixHint')}
      >
        <Input
          value={draft.labelPrefix}
          disabled={isBusy}
          onChange={(event) => {
            onChange({ ...draft, labelPrefix: event.target.value });
          }}
        />
      </Field>
    </div>
  );
}

function SingleKeyFields({ draft, problem, isBusy, onChange }: AddFormProps): ReactNode {
  const { t } = useI18n();
  const keyError = problem === 'keyRequired' ? t(FORM_PROBLEM_KEYS.keyRequired) : null;
  return (
    <div className="space-y-3">
      <Field
        label={t('capability.credential.keyLabel')}
        hint={t('capability.credential.keyHint')}
        error={keyError}
        required
      >
        {({ id, describedBy }) => (
          <Input
            id={id}
            aria-describedby={describedBy}
            type="password"
            mono
            value={draft.key}
            disabled={isBusy}
            autoComplete="off"
            spellCheck={false}
            invalid={keyError !== null}
            onChange={(event) => {
              onChange({ ...draft, key: event.target.value });
            }}
          />
        )}
      </Field>
      <LabelNoteFields
        fields={draft}
        problem={keyError === null ? problem : null}
        isBusy={isBusy}
        onChange={(patch) => {
          onChange({ ...draft, ...patch });
        }}
      />
    </div>
  );
}

/** The add form: one key with its details, or a pasted block with a label prefix. */
export function AddForm(props: AddFormProps): ReactNode {
  return props.draft.mode === 'paste' ? <PasteFields {...props} /> : <SingleKeyFields {...props} />;
}
