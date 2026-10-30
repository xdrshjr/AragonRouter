'use client';

import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { Button } from '@/components/ui/Button';
import { Field, Input } from '@/components/ui/Input';
import { Modal } from '@/components/ui/Modal';
import { Switch } from '@/components/ui/Switch';
import { useAsyncAction } from '@/components/console/use-admin-query';
import { useSessionExpiryRedirect } from '@/components/console/AuthGuard';
import { createCredential, updateCredential } from '@/components/console/api';
import {
  EMPTY_CREDENTIAL_FORM,
  buildCreateCredentialPayload,
  buildUpdateCredentialPayload,
  hasErrors,
  validateCredentialForm,
  type CredentialFormValues,
  type ValidationErrors,
} from '@/components/console/validation';
import { CREDENTIAL_LABEL_MAX_LENGTH, type CredentialPublic } from '@/components/console/types';

export type CredentialFormTarget = CredentialPublic | 'create' | null;

type FormChange = (
  change: Partial<CredentialFormValues>,
  field: keyof CredentialFormValues,
) => void;

export interface CredentialFormFieldsProps {
  /** The key being edited, or `null` for the add form. */
  editing: CredentialPublic | null;
  values: CredentialFormValues;
  errors: ValidationErrors;
  pending: boolean;
  onChange: FormChange;
  onSubmit: () => void;
}

interface FieldGroupProps {
  editing: CredentialPublic | null;
  values: CredentialFormValues;
  errors: ValidationErrors;
  pending: boolean;
  onChange: FormChange;
}

function LabelField({ values, errors, pending, onChange }: FieldGroupProps): ReactNode {
  return (
    <Field
      label="Label"
      error={errors.label || null}
      hint={`Optional, up to ${CREDENTIAL_LABEL_MAX_LENGTH} characters. Unnamed keys are numbered.`}
    >
      {({ id, describedBy }) => (
        <Input
          id={id}
          value={values.label}
          onChange={(event) => {
            onChange({ label: event.target.value }, 'label');
          }}
          placeholder="Team account"
          autoComplete="off"
          maxLength={CREDENTIAL_LABEL_MAX_LENGTH + 16}
          invalid={Boolean(errors.label)}
          aria-describedby={describedBy}
          disabled={pending}
          autoFocus
        />
      )}
    </Field>
  );
}

function SecretField({ editing, values, errors, pending, onChange }: FieldGroupProps): ReactNode {
  const hint = editing
    ? `Currently ${editing.maskedKey || '••••'}. Leave blank to keep it.`
    : 'Stored encrypted; only a masked form is ever shown.';
  return (
    <Field label="API key" required={!editing} error={errors.apiKey || null} hint={hint}>
      {({ id, describedBy }) => (
        <Input
          id={id}
          type="password"
          value={values.apiKey}
          onChange={(event) => {
            onChange({ apiKey: event.target.value }, 'apiKey');
          }}
          placeholder={editing ? 'Leave blank to keep the current key' : 'sk-…'}
          autoComplete="new-password"
          spellCheck={false}
          invalid={Boolean(errors.apiKey)}
          aria-describedby={describedBy}
          disabled={pending}
          mono
        />
      )}
    </Field>
  );
}

function EnabledField({ values, pending, onChange }: FieldGroupProps): ReactNode {
  return (
    <Field label="Availability" hint="A disabled key is never used for traffic.">
      {({ id, describedBy }) => (
        <Switch
          id={id}
          checked={values.enabled}
          onCheckedChange={(next) => {
            onChange({ enabled: next }, 'enabled');
          }}
          label="Key enabled"
          description={values.enabled ? 'Enabled, in rotation' : 'Disabled, kept out of rotation'}
          disabled={pending}
          describedBy={describedBy}
        />
      )}
    </Field>
  );
}

/**
 * The add / edit key form.
 *
 * The secret is a password input, never prefilled: an edit shows the stored mask as a hint
 * and keeps the key when the field is left blank.
 */
export function CredentialFormFields(props: CredentialFormFieldsProps): ReactNode {
  const { onSubmit } = props;
  return (
    <form
      noValidate
      className="space-y-3"
      onSubmit={(event) => {
        event.preventDefault();
        onSubmit();
      }}
    >
      <LabelField {...props} />
      <SecretField {...props} />
      <EnabledField {...props} />
    </form>
  );
}

function initialValues(target: CredentialPublic | 'create'): CredentialFormValues {
  if (target === 'create') return { ...EMPTY_CREDENTIAL_FORM };
  return { label: target.label, apiKey: '', enabled: target.enabled };
}

interface CredentialForm {
  editing: CredentialPublic | null;
  values: CredentialFormValues;
  errors: ValidationErrors;
  action: ReturnType<typeof useAsyncAction>;
  change: FormChange;
  submit: () => void;
}

/** Form state, validation and the create / update request behind the dialog. */
function useCredentialForm(
  providerId: string,
  target: CredentialFormTarget,
  onSaved: (credential: CredentialPublic, created: boolean) => void,
): CredentialForm {
  const editing = target !== null && target !== 'create' ? target : null;
  const action = useAsyncAction();
  useSessionExpiryRedirect(action.error);
  const [values, setValues] = useState<CredentialFormValues>(EMPTY_CREDENTIAL_FORM);
  const [errors, setErrors] = useState<ValidationErrors>({});
  const { reset, run } = action;

  // The secret is dropped the moment the dialog closes, and a new target starts clean.
  useEffect(() => {
    setErrors({});
    reset();
    setValues(target === null ? EMPTY_CREDENTIAL_FORM : initialValues(target));
  }, [target, reset]);

  const submit = useCallback(() => {
    if (target === null) return;
    const found = validateCredentialForm(values, { mode: editing ? 'edit' : 'create' });
    if (hasErrors(found)) {
      setErrors(found);
      return;
    }
    setErrors({});
    void run(() =>
      editing
        ? updateCredential(providerId, editing.id, buildUpdateCredentialPayload(values, editing))
        : createCredential(providerId, buildCreateCredentialPayload(values)),
    ).then((saved) => {
      if (saved !== null) onSaved(saved, editing === null);
    });
  }, [editing, onSaved, providerId, run, target, values]);

  const change = useCallback<FormChange>((patch, field) => {
    setValues((current) => ({ ...current, ...patch }));
    setErrors((current) => ({ ...current, [field]: '' }));
  }, []);

  return { editing, values, errors, action, change, submit };
}

export interface CredentialFormDialogProps {
  providerId: string;
  /** `null` closes the dialog; a key edits it; `'create'` adds a new one. */
  target: CredentialFormTarget;
  onClose: () => void;
  onSaved: (credential: CredentialPublic, created: boolean) => void;
}

/** Add or edit one key. The state is dropped when the dialog closes. */
export function CredentialFormDialog({
  providerId,
  target,
  onClose,
  onSaved,
}: CredentialFormDialogProps): ReactNode {
  const form = useCredentialForm(providerId, target, onSaved);
  const { editing, action } = form;
  return (
    <Modal
      open={target !== null}
      onClose={onClose}
      title={editing ? 'Edit key' : 'Add key'}
      description={
        editing
          ? 'Leave the key blank to keep the stored one. A new key resets its health.'
          : 'The key is encrypted at rest and never displayed again.'
      }
      busy={action.pending}
      error={action.error?.message ?? null}
      footer={
        <>
          <Button variant="secondary" size="sm" onClick={onClose} disabled={action.pending}>
            Cancel
          </Button>
          <Button
            variant="primary"
            size="sm"
            loading={action.pending}
            loadingLabel="Saving"
            onClick={form.submit}
          >
            {editing ? 'Save changes' : 'Add key'}
          </Button>
        </>
      }
    >
      <CredentialFormFields
        editing={editing}
        values={form.values}
        errors={form.errors}
        pending={action.pending}
        onChange={form.change}
        onSubmit={form.submit}
      />
    </Modal>
  );
}
