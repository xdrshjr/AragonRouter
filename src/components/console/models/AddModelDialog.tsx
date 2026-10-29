'use client';

import { useCallback, useState, type ReactNode } from 'react';
import { Modal } from '@/components/ui/Modal';
import { Button } from '@/components/ui/Button';
import { useAuth } from '@/components/auth/auth-context';
import { useSessionExpiryRedirect } from '@/components/console/AuthGuard';
import { useAsyncAction } from '@/components/console/use-admin-query';
import { createModel } from '@/components/console/api';
import {
  EMPTY_MODEL_FORM,
  MODEL_ID_MAX_LENGTH,
  MODEL_NOTE_MAX_LENGTH,
  MODEL_PROVIDER_MAX_LENGTH,
  buildCreateModelPayload,
  emptyModelFormErrors,
  hasModelFormErrors,
  validateModelForm,
  type ModelFormErrors,
  type ModelFormValues,
} from '@/components/console/validation';
import type { ModelPublic } from '@/components/console/types';
import { TextField } from '@/components/console/users/user-fields';
import {
  NEW_MODEL_NOTE,
  describeModelFailure,
} from '@/components/console/models/model-copy';

export interface AddModelDialogProps {
  open: boolean;
  onClose: () => void;
  onCreated: (model: ModelPublic) => void;
}

/** The three text fields of the dialog, in the order an operator expects. */
const FIELDS: readonly {
  key: keyof ModelFormValues;
  label: string;
  hint: string;
  maxLength: number;
  required: boolean;
}[] = [
  {
    key: 'modelId',
    label: 'Model name',
    hint: 'Exactly the id the upstream expects, for example claude-sonnet-4-20250514.',
    maxLength: MODEL_ID_MAX_LENGTH,
    required: true,
  },
  {
    key: 'provider',
    label: 'Provider',
    hint: 'Optional label of the upstream that serves it. A sync fills this in.',
    maxLength: MODEL_PROVIDER_MAX_LENGTH,
    required: false,
  },
  {
    key: 'note',
    label: 'Note',
    hint: 'Optional. Shown under the model name in the matrix.',
    maxLength: MODEL_NOTE_MAX_LENGTH,
    required: false,
  },
];

/**
 * `POST /api/admin/models` behind a dialog.
 *
 * The client validates first with the same rules the catalog enforces
 * (`validation.ts` mirrors `normalizeModelId`), so a blank or over-long model name is
 * reported next to the field instead of after a round trip; the server stays the
 * authority and its own refusal is rendered through `describeModelFailure`.
 *
 * The dialog states the default-open rule in the body and never sends a grant: a new
 * model is opened for all three tiers by the store (C-CATALOG), which is why adding a
 * model can never be the step that locks a tier out.
 */
export function AddModelDialog({ open, onClose, onCreated }: AddModelDialogProps): ReactNode {
  const auth = useAuth();
  const action = useAsyncAction();
  const [values, setValues] = useState<ModelFormValues>(EMPTY_MODEL_FORM);
  const [errors, setErrors] = useState<ModelFormErrors>(emptyModelFormErrors());

  useSessionExpiryRedirect(action.error);

  const close = useCallback(() => {
    setValues(EMPTY_MODEL_FORM);
    setErrors(emptyModelFormErrors());
    action.reset();
    onClose();
  }, [action, onClose]);

  const updateField = useCallback(
    (key: keyof ModelFormValues, value: string) => {
      setValues((current) => ({ ...current, [key]: value }));
      setErrors((current) => ({ ...current, [key]: null }));
      action.reset();
    },
    [action],
  );

  const submit = useCallback(async () => {
    if (!auth.isAdmin) {
      auth.openLogin('login');
      return;
    }
    const found = validateModelForm(values);
    if (hasModelFormErrors(found)) {
      setErrors(found);
      return;
    }
    setErrors(emptyModelFormErrors());
    const created = await action.run(() => createModel(buildCreateModelPayload(values)));
    if (!created) return;
    setValues(EMPTY_MODEL_FORM);
    setErrors(emptyModelFormErrors());
    onCreated(created);
  }, [action, auth, onCreated, values]);

  return (
    <Modal
      open={open}
      onClose={close}
      title="Add a model"
      description="Record a model in the catalog so the tier switches can govern it."
      size="md"
      busy={action.pending}
      error={action.error ? describeModelFailure(action.error) : null}
      footer={
        <>
          <Button variant="secondary" size="sm" onClick={close} disabled={action.pending}>
            Cancel
          </Button>
          <Button
            variant="primary"
            size="sm"
            onClick={() => {
              void submit();
            }}
            loading={action.pending}
            loadingLabel="Adding"
          >
            Add model
          </Button>
        </>
      }
    >
      <form
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
        noValidate
        className="space-y-3"
      >
        {FIELDS.map((field) => (
          <TextField
            key={field.key}
            label={field.label}
            hint={field.hint}
            error={errors[field.key]}
            required={field.required}
            name={field.key}
            value={values[field.key]}
            autoComplete="off"
            maxLength={field.maxLength}
            autoFocus={field.key === 'modelId'}
            disabled={action.pending}
            onChange={(value) => updateField(field.key, value)}
          />
        ))}
        <p
          className={
            'rounded-md border border-border-strong bg-surface-2 px-2.5 py-2 ' +
            'text-[11px] leading-4 text-muted'
          }
        >
          {NEW_MODEL_NOTE}
        </p>
      </form>
    </Modal>
  );
}
