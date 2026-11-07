'use client';

import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { Button } from '@/components/ui/Button';
import { Checkbox } from '@/components/ui/Checkbox';
import { Input } from '@/components/ui/Input';
import { Modal } from '@/components/ui/Modal';
import { Switch } from '@/components/ui/Switch';
import { useAsyncAction } from '@/components/console/use-admin-query';
import { createAirport, updateAirport } from '@/components/console/api';
import type { AirportPublic, AirportSyncReport } from '@/components/console/types';
import {
  AIRPORT_NAME_MAX_LENGTH, SUBSCRIPTION_URL_KEEP_NOTE, SYNC_INTERVAL_MAX, SYNC_INTERVAL_MIN,
  SYNC_NOW_NOTE, airportToFormValues, buildCreateAirportInput, buildUpdateAirportInput,
  describeAirportFailure, emptyAirportForm, emptyAirportFormErrors, hasAirportFormErrors,
  validateAirportForm, type AirportFormErrors, type AirportFormValues,
} from '@/components/console/airports/airport-copy';

export interface AirportFormDialogProps {
  open: boolean;
  mode: 'create' | 'edit';
  /** The airport being edited; `null` when creating. */
  airport: AirportPublic | null;
  onClose: () => void;
  /** Receives the stored airport, and the first sync report when `syncNow` ran. */
  onSaved: (airport: AirportPublic, created: boolean, sync?: AirportSyncReport) => void;
}

/** One field's message, or nothing. */
function FieldError({ message }: { message: string | null }): ReactNode {
  if (message === null) return null;
  return (
    <p role="alert" className="mt-1 text-[11px] leading-4 text-danger">
      {message}
    </p>
  );
}

/** The three scalar fields of the form (name, URL, interval). */
function AirportFields(props: {
  values: AirportFormValues;
  errors: AirportFormErrors;
  isEdit: boolean;
  pending: boolean;
  onChange: (patch: Partial<AirportFormValues>) => void;
}): ReactNode {
  const { values, errors, isEdit, pending, onChange } = props;
  return (
    <div className="space-y-3">
      <div>
        <label className="label-caps" htmlFor="airport-name">
          Name <span className="text-danger">*</span>
        </label>
        <Input
          id="airport-name"
          value={values.name}
          disabled={pending}
          maxLength={AIRPORT_NAME_MAX_LENGTH}
          placeholder="HK-Premium"
          invalid={errors.name !== null}
          onChange={(event) => {
            onChange({ name: event.target.value });
          }}
        />
        <FieldError message={errors.name} />
      </div>
      <div>
        <label className="label-caps" htmlFor="airport-subscription-url">
          Subscription URL {isEdit ? null : <span className="text-danger">*</span>}
        </label>
        <Input
          id="airport-subscription-url"
          mono
          value={values.subscriptionUrl}
          disabled={pending}
          placeholder="https://example.com/sub?token=…"
          invalid={errors.subscriptionUrl !== null}
          onChange={(event) => {
            onChange({ subscriptionUrl: event.target.value });
          }}
        />
        <FieldError message={errors.subscriptionUrl} />
        <p className="mt-1 text-[11px] leading-4 text-muted">
          {isEdit
            ? SUBSCRIPTION_URL_KEEP_NOTE
            : 'The URL is sealed on the server; the list only shows its host and a redacted token.'}
        </p>
      </div>
      <div className="w-40">
        <label className="label-caps" htmlFor="airport-sync-interval">
          Sync every (minutes)
        </label>
        <Input
          id="airport-sync-interval"
          mono
          value={values.syncIntervalMin}
          disabled={pending || !values.autoSync}
          invalid={errors.syncIntervalMin !== null}
          onChange={(event) => {
            onChange({ syncIntervalMin: event.target.value });
          }}
        />
        <FieldError message={errors.syncIntervalMin} />
        <p className="mt-1 text-[11px] leading-4 text-muted">
          {`${SYNC_INTERVAL_MIN}..${SYNC_INTERVAL_MAX} minutes; only used when auto-sync is on.`}
        </p>
      </div>
    </div>
  );
}

/**
 * Create or edit one airport.
 *
 * The two switches are the whole configuration: whether the pool is used at all, and whether
 * the subscription is re-imported on a schedule. `Sync now` exists only on create, where it
 * is the difference between "stored a URL" and "imported a pool" - and it is still a
 * preview-then-apply decision, because the report comes back to the caller.
 */
export function AirportFormDialog({
  open,
  mode,
  airport,
  onClose,
  onSaved,
}: AirportFormDialogProps): ReactNode {
  const action = useAsyncAction();
  const [values, setValues] = useState<AirportFormValues>(() => emptyAirportForm());
  const [errors, setErrors] = useState<AirportFormErrors>(() => emptyAirportFormErrors());
  const airportRef = useRef(airport);
  airportRef.current = airport;
  const resetRef = useRef(action.reset);
  resetRef.current = action.reset;

  useEffect(() => {
    if (!open) return;
    const current = airportRef.current;
    setValues(current === null ? emptyAirportForm() : airportToFormValues(current));
    setErrors(emptyAirportFormErrors());
    resetRef.current();
  }, [open, airport]);

  const change = useCallback((patch: Partial<AirportFormValues>) => {
    setValues((previous) => ({ ...previous, ...patch }));
    setErrors(emptyAirportFormErrors());
  }, []);

  const close = useCallback(() => {
    setErrors(emptyAirportFormErrors());
    action.reset();
    onClose();
  }, [action, onClose]);

  const submit = useCallback(async () => {
    const found = validateAirportForm(values, mode);
    if (hasAirportFormErrors(found)) {
      setErrors(found);
      return;
    }
    const created = mode === 'create';
    if (created) {
      const result = await action.run(() => createAirport(buildCreateAirportInput(values)));
      if (result === null) return;
      onSaved(result.airport, true, result.sync);
      return;
    }
    if (airport === null) return;
    const saved = await action.run(() =>
      updateAirport(airport.id, buildUpdateAirportInput(values)),
    );
    if (saved === null) return;
    onSaved(saved, false);
  }, [action, airport, mode, onSaved, values]);

  const isEdit = mode === 'edit';
  return (
    <Modal
      open={open}
      onClose={close}
      title={isEdit ? `Edit ${airport?.name ?? 'airport'}` : 'Add an airport'}
      description="One subscription URL becomes a pool of egress nodes."
      busy={action.pending}
      error={action.error === null ? null : describeAirportFailure(action.error)}
      footer={
        <>
          <Button variant="secondary" size="sm" onClick={close} disabled={action.pending}>
            Cancel
          </Button>
          <Button
            variant="primary"
            size="sm"
            loading={action.pending}
            loadingLabel="Saving"
            onClick={() => {
              void submit();
            }}
          >
            {isEdit ? 'Save airport' : 'Add airport'}
          </Button>
        </>
      }
    >
      <form
        className="space-y-4"
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
      >
        <AirportFields
          values={values}
          errors={errors}
          isEdit={isEdit}
          pending={action.pending}
          onChange={change}
        />
        <section className="space-y-2">
          <Switch
            checked={values.enabled}
            disabled={action.pending}
            label="Airport enabled"
            description={values.enabled ? 'Enabled' : 'Disabled'}
            onCheckedChange={(enabled) => {
              change({ enabled });
            }}
          />
          <Switch
            checked={values.autoSync}
            disabled={action.pending}
            label="Automatic sync"
            description={values.autoSync ? 'Synced on a schedule' : 'Manual sync only'}
            onCheckedChange={(autoSync) => {
              change({ autoSync });
            }}
          />
          {isEdit ? null : (
            <div className="flex items-start gap-2 pt-1">
              <Checkbox
                checked={values.syncNow}
                disabled={action.pending}
                label="Sync now"
                onCheckedChange={(syncNow) => {
                  change({ syncNow });
                }}
              />
              <span className="text-[11px] leading-4 text-muted">{SYNC_NOW_NOTE}</span>
            </div>
          )}
        </section>
      </form>
    </Modal>
  );
}
