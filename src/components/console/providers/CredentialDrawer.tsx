'use client';

import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { Plug } from 'lucide-react';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Drawer } from '@/components/ui/Drawer';
import { Field, Input, Textarea } from '@/components/ui/Input';
import { Tabs } from '@/components/ui/Tabs';
import { useAsyncAction } from '@/components/console/use-admin-query';
import { useSessionExpiryRedirect } from '@/components/console/AuthGuard';
import { updateCredential } from '@/components/console/api';
import { EXPIRY_HINT, NOTE_HINT, RPM_HINT } from '@/components/console/credential-copy';
import {
  buildMetaPatch,
  metaValuesOf,
  validateCredentialMeta,
  type CredentialMetaValues,
} from '@/components/console/credential-meta';
import {
  describeCooldownNote,
  describeExpiry,
  describeLastCheck,
  describeTraffic,
} from '@/components/console/credential-view';
import { formatDateTime } from '@/components/console/format';
import { CredentialStatus } from '@/components/console/providers/CredentialStatus';
import { CredentialTimeline } from '@/components/console/providers/CredentialTimeline';
import { CredentialUsagePanel } from '@/components/console/providers/CredentialUsagePanel';
import {
  CREDENTIAL_NOTE_MAX_LENGTH,
  RPM_LIMIT_MAX,
  RPM_LIMIT_MIN,
  type CredentialPublic,
} from '@/components/console/types';

export type DrawerTab = 'overview' | 'activity' | 'usage';

const TAB_ITEMS = [
  { value: 'overview', label: 'Overview' },
  { value: 'activity', label: 'Activity' },
  { value: 'usage', label: 'Usage' },
] as const;

function Fact({ label, children }: { label: string; children: ReactNode }): ReactNode {
  return (
    <div className="flex items-start justify-between gap-4 py-1.5">
      <dt className="text-xs text-muted">{label}</dt>
      <dd className="min-w-0 break-words text-right text-xs text-text">{children}</dd>
    </div>
  );
}

/** Read-only facts: status, cooldown, last error, last check, traffic. */
function Facts({ credential, now }: { credential: CredentialPublic; now: number }): ReactNode {
  const traffic = describeTraffic(credential, now);
  const expiry = describeExpiry(credential, now);
  const note = describeCooldownNote(credential, now);
  return (
    <div>
      <div className="flex flex-wrap items-center gap-2">
        <CredentialStatus credential={credential} now={now} />
        {expiry.title !== null ? (
          <Badge tone={expiry.tone === 'danger' ? 'danger' : 'neutral'} title={expiry.title}>
            {expiry.label}
          </Badge>
        ) : null}
      </div>
      <dl className="mt-3 divide-y divide-border">
        <Fact label="Key">
          <span className="mono">{credential.maskedKey || '••••'}</span>
        </Fact>
        <Fact label="Last check">{describeLastCheck(credential, now)}</Fact>
        <Fact label="Traffic">
          {traffic.counts} · {traffic.lastUsed}
        </Fact>
        {note ? <Fact label="Cooldown">{note}</Fact> : null}
        <Fact label="Expiry">
          <span title={expiry.title ?? undefined}>{expiry.label}</span>
        </Fact>
        <Fact label="Added">{formatDateTime(credential.createdAt)}</Fact>
      </dl>
      {credential.lastError ? (
        <div className="mt-3 rounded-md border border-border bg-surface-2 px-3 py-2">
          <p className="label-caps">Last error</p>
          <p className="mt-1 break-words text-xs leading-5 text-text">{credential.lastError}</p>
        </div>
      ) : null}
    </div>
  );
}

interface MetaFormProps {
  providerId: string;
  credential: CredentialPublic;
  now: number;
  onUpdated: (credential: CredentialPublic) => void;
}

/** Note, expiry and the soft RPM cap: edited here, saved with one PATCH. */
function MetaForm({ providerId, credential, now, onUpdated }: MetaFormProps): ReactNode {
  const saved = metaValuesOf(credential);
  const [values, setValues] = useState<CredentialMetaValues>(saved);
  const action = useAsyncAction();
  useSessionExpiryRedirect(action.error);
  const { run } = action;

  // A refreshed row (a save, a test) is the authority again.
  useEffect(() => {
    setValues(metaValuesOf(credential));
  }, [credential]);

  const errors = validateCredentialMeta(values, now);
  const patch = buildMetaPatch(saved, values);
  const invalid = Object.keys(errors).length > 0;
  const set = (change: Partial<CredentialMetaValues>): void => {
    setValues((current) => ({ ...current, ...change }));
  };

  const save = useCallback(() => {
    if (patch === null) return;
    void run(() => updateCredential(providerId, credential.id, patch)).then((updated) => {
      if (updated !== null) onUpdated(updated);
    });
  }, [patch, run, providerId, credential.id, onUpdated]);

  return (
    <form
      className="space-y-3"
      onSubmit={(event) => {
        event.preventDefault();
        if (!invalid) save();
      }}
    >
      <Field label="Note" hint={NOTE_HINT} error={errors.note ?? null}>
        {({ id, describedBy }) => (
          <Textarea
            id={id}
            rows={2}
            value={values.note}
            maxLength={CREDENTIAL_NOTE_MAX_LENGTH + 20}
            aria-describedby={describedBy}
            invalid={errors.note !== undefined}
            disabled={action.pending}
            autoComplete="off"
            onChange={(event) => {
              set({ note: event.target.value });
            }}
          />
        )}
      </Field>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <Field label="Expires on" hint={EXPIRY_HINT} error={errors.expiresOn ?? null}>
          {({ id, describedBy }) => (
            <Input
              id={id}
              type="date"
              value={values.expiresOn}
              aria-describedby={describedBy}
              invalid={errors.expiresOn !== undefined}
              disabled={action.pending}
              onChange={(event) => {
                set({ expiresOn: event.target.value });
              }}
            />
          )}
        </Field>
        <Field label="Requests per minute (soft)" hint={RPM_HINT} error={errors.rpmLimit ?? null}>
          {({ id, describedBy }) => (
            <Input
              id={id}
              inputMode="numeric"
              value={values.rpmLimit}
              placeholder={`${RPM_LIMIT_MIN}–${RPM_LIMIT_MAX}`}
              aria-describedby={describedBy}
              invalid={errors.rpmLimit !== undefined}
              disabled={action.pending}
              onChange={(event) => {
                set({ rpmLimit: event.target.value });
              }}
            />
          )}
        </Field>
      </div>
      {action.error ? (
        <p role="alert" className="text-xs leading-5 text-danger">
          {action.error.message}
        </p>
      ) : null}
      <div className="flex justify-end">
        <Button
          type="submit"
          size="sm"
          variant="primary"
          disabled={patch === null || invalid}
          loading={action.pending}
          loadingLabel="Saving"
        >
          Save details
        </Button>
      </div>
    </form>
  );
}

export interface CredentialDrawerProps {
  providerId: string;
  /** The key to show, or `null` when the drawer is closed. */
  credential: CredentialPublic | null;
  now: number;
  onClose: () => void;
  onUpdated: (credential: CredentialPublic) => void;
  onTest: (credential: CredentialPublic) => void;
}

/**
 * Details of one key in a slide-over: Overview (status, facts, editable note / expiry /
 * RPM cap), Activity (its timeline) and Usage (what it served). Opening it never changes
 * the selection or the filters behind it.
 */
export function CredentialDrawer({
  providerId,
  credential,
  now,
  onClose,
  onUpdated,
  onTest,
}: CredentialDrawerProps): ReactNode {
  const [tab, setTab] = useState<DrawerTab>('overview');
  const id = credential?.id ?? null;
  // Every key opens on Overview.
  useEffect(() => {
    setTab('overview');
  }, [id]);

  return (
    <Drawer
      open={credential !== null}
      onClose={onClose}
      title={credential?.label ?? 'Key'}
      description={credential ? 'Details, activity and usage of this key' : undefined}
      footer={
        credential ? (
          <Button
            size="sm"
            variant="secondary"
            leftIcon={<Plug size={13} aria-hidden="true" />}
            onClick={() => {
              onTest(credential);
            }}
          >
            Test this key
          </Button>
        ) : undefined
      }
    >
      {credential ? (
        <div className="space-y-4">
          <Tabs items={TAB_ITEMS} value={tab} onChange={setTab} label="Key details" />
          <div role="tabpanel" aria-label={TAB_ITEMS.find((item) => item.value === tab)?.label}>
            {tab === 'overview' ? (
              <div className="space-y-5">
                <Facts credential={credential} now={now} />
                <MetaForm
                  providerId={providerId}
                  credential={credential}
                  now={now}
                  onUpdated={onUpdated}
                />
              </div>
            ) : null}
            {tab === 'activity' ? (
              <CredentialTimeline providerId={providerId} credentialId={credential.id} now={now} />
            ) : null}
            {tab === 'usage' ? (
              <CredentialUsagePanel providerId={providerId} credentialId={credential.id} />
            ) : null}
          </div>
        </div>
      ) : null}
    </Drawer>
  );
}
