'use client';

import type { ReactNode } from 'react';
import Link from 'next/link';
import { Button } from '@/components/ui/Button';
import { Field, Input } from '@/components/ui/Input';
import { Modal } from '@/components/ui/Modal';
import { Select } from '@/components/ui/Select';
import { Switch } from '@/components/ui/Switch';
import { ADD_PROVIDER_KEY_HINT } from '@/components/console/credential-copy';
import { keysPageHref } from '@/components/console/credential-view';
import type { ProviderFormValues, ValidationErrors } from '@/components/console/validation';
import { PROTOCOLS, type Protocol, type ProviderPublic } from '@/components/console/types';

const PROTOCOL_OPTIONS = PROTOCOLS.map((protocol) => ({
  value: protocol,
  label: protocol === 'anthropic' ? 'Anthropic messages' : 'OpenAI compatible',
}));

type FormChange = (change: Partial<ProviderFormValues>, field: keyof ProviderFormValues) => void;

export interface ProviderFormFieldsProps {
  /** The provider being edited, or `null` for the create form. */
  editing: ProviderPublic | null;
  form: ProviderFormValues;
  errors: ValidationErrors;
  pending: boolean;
  onChange: FormChange;
  onSubmit: () => void;
}

export interface ProviderFormDialogProps extends Omit<ProviderFormFieldsProps, 'onSubmit'> {
  open: boolean;
  /** Failure of the submitted request, shown inside the dialog. */
  error: string | null;
  onSubmit: () => void;
  onClose: () => void;
}

/** Number of keys in a provider's pool; a server without the pool reads as zero. */
export function keysInPool(provider: ProviderPublic | null): number {
  return provider?.credentials?.total ?? 0;
}

function describeDialog(editing: ProviderPublic | null): string {
  if (editing === null) return 'Create the provider now and add its keys on the next page.';
  if (keysInPool(editing) > 0) return 'Keys are managed on the provider’s Keys page.';
  return 'Leave the API key blank to add keys later.';
}

/** Read-only replacement for the key field once a pool exists: a key cannot be "replaced". */
function PoolKeysLine({ provider }: { provider: ProviderPublic }): ReactNode {
  return (
    <p
      className={
        'rounded-md border border-border bg-surface-2 px-3 py-2 ' +
        'text-xs leading-5 text-muted'
      }
    >
      Keys: <span className="tabular text-text">{keysInPool(provider)} in pool</span> ·{' '}
      <Link
        href={keysPageHref(provider.id)}
        className="font-medium text-brand hover:underline"
      >
        Manage keys →
      </Link>
    </p>
  );
}

interface FieldProps {
  form: ProviderFormValues;
  errors: ValidationErrors;
  pending: boolean;
  onChange: FormChange;
}

function NameField({ form, errors, pending, onChange }: FieldProps): ReactNode {
  return (
    <Field label="Name" error={errors.name || null} required hint="Up to 64 characters.">
      {({ id, describedBy }) => (
        <Input
          id={id}
          value={form.name}
          onChange={(event) => {
            onChange({ name: event.target.value }, 'name');
          }}
          placeholder="Anthropic production"
          autoComplete="off"
          maxLength={80}
          invalid={Boolean(errors.name)}
          aria-describedby={describedBy}
          disabled={pending}
          autoFocus
        />
      )}
    </Field>
  );
}

function ProtocolField({ form, errors, pending, onChange }: FieldProps): ReactNode {
  return (
    <Field
      label="Protocol"
      error={errors.protocol || null}
      required
      hint="Determines the upstream auth header and body format."
    >
      {({ id, describedBy }) => (
        <Select
          id={id}
          options={PROTOCOL_OPTIONS}
          value={form.protocol}
          onChange={(event) => {
            onChange({ protocol: event.target.value as Protocol }, 'protocol');
          }}
          invalid={Boolean(errors.protocol)}
          aria-describedby={describedBy}
          disabled={pending}
        />
      )}
    </Field>
  );
}

function BaseUrlField({ form, errors, pending, onChange }: FieldProps): ReactNode {
  return (
    <Field
      label="Base URL"
      error={errors.baseUrl || null}
      required
      hint="Absolute http(s) URL without a trailing path. The relay appends /v1/… itself."
    >
      {({ id, describedBy }) => (
        <Input
          id={id}
          value={form.baseUrl}
          onChange={(event) => {
            onChange({ baseUrl: event.target.value }, 'baseUrl');
          }}
          placeholder="https://api.anthropic.com"
          inputMode="url"
          autoComplete="off"
          autoCapitalize="off"
          spellCheck={false}
          invalid={Boolean(errors.baseUrl)}
          aria-describedby={describedBy}
          disabled={pending}
          mono
        />
      )}
    </Field>
  );
}

function ApiKeyField({
  editing,
  form,
  errors,
  pending,
  onChange,
}: FieldProps & { editing: ProviderPublic | null }): ReactNode {
  return (
    <Field
      label={editing ? 'API key' : 'Upstream API key'}
      error={errors.apiKey || null}
      hint={
        editing ? 'No keys yet. Typing one here adds it as the first key.' : ADD_PROVIDER_KEY_HINT
      }
    >
      {({ id, describedBy }) => (
        <Input
          id={id}
          type="password"
          value={form.apiKey}
          onChange={(event) => {
            onChange({ apiKey: event.target.value }, 'apiKey');
          }}
          placeholder={editing ? 'Leave blank to add keys later' : 'sk-…'}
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

function AvailabilityField({ form, pending, onChange }: FieldProps): ReactNode {
  return (
    <Field label="Availability" hint="Disabled providers are skipped by the relay.">
      {({ id, describedBy }) => (
        <Switch
          id={id}
          checked={form.enabled}
          onCheckedChange={(next) => {
            onChange({ enabled: next }, 'enabled');
          }}
          label="Provider enabled"
          description={form.enabled ? 'Enabled, serving traffic' : 'Disabled, skipped by the relay'}
          disabled={pending}
          describedBy={describedBy}
        />
      )}
    </Field>
  );
}

/**
 * The provider form.
 *
 * The key is optional on create (more keys come from the Keys page). On edit it is shown
 * only while the pool is empty - there it adds the first key; once the pool holds a key
 * the field is replaced by a read-only "Keys: N in pool" line, because a single key can no
 * longer be the one being "replaced" and the gateway would refuse the attempt.
 */
export function ProviderFormFields(props: ProviderFormFieldsProps): ReactNode {
  const { editing, onSubmit } = props;
  const showKeyField = editing === null || keysInPool(editing) === 0;
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        onSubmit();
      }}
      noValidate
      className="space-y-3"
    >
      <NameField {...props} />
      <ProtocolField {...props} />
      <BaseUrlField {...props} />
      {showKeyField ? <ApiKeyField {...props} /> : null}
      {!showKeyField && editing ? <PoolKeysLine provider={editing} /> : null}
      <AvailabilityField {...props} />
    </form>
  );
}

/** Create / edit dialog around {@link ProviderFormFields}. */
export function ProviderFormDialog(props: ProviderFormDialogProps): ReactNode {
  const { editing, pending, onClose, onSubmit } = props;
  return (
    <Modal
      open={props.open}
      onClose={onClose}
      title={editing ? 'Edit provider' : 'Add provider'}
      description={describeDialog(editing)}
      size="md"
      busy={pending}
      error={props.error}
      footer={
        <>
          <Button variant="secondary" size="sm" onClick={onClose} disabled={pending}>
            Cancel
          </Button>
          <Button
            variant="primary"
            size="sm"
            onClick={onSubmit}
            loading={pending}
            loadingLabel="Saving"
          >
            {editing ? 'Save changes' : 'Add provider'}
          </Button>
        </>
      }
    >
      <ProviderFormFields
        editing={editing}
        form={props.form}
        errors={props.errors}
        pending={pending}
        onChange={props.onChange}
        onSubmit={onSubmit}
      />
    </Modal>
  );
}
