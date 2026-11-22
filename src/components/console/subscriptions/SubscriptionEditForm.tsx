'use client';

import { useMemo, useState, type ReactNode } from 'react';
import { Button } from '@/components/ui/Button';
import { Checkbox } from '@/components/ui/Checkbox';
import { Field, Input } from '@/components/ui/Input';
import { Select } from '@/components/ui/Select';
import { Switch } from '@/components/ui/Switch';
import {
  PLAN_IDS,
  grantSubscription,
  updateAdminSubscription,
  type AdminSubscriptionRow,
  type PlanId,
} from '@/components/console/api';
import { useSessionExpiryRedirect } from '@/components/console/AuthGuard';
import { PLAN_KEYS, describeBillingError } from '@/components/console/billing/billing-copy';
import {
  buildGrantInput,
  buildUpdatePatch,
  formValuesFromRow,
  type SubscriptionFormValues,
} from '@/components/console/subscriptions/subscription-form';
import { useAsyncAction } from '@/components/console/use-admin-query';
import { useI18n } from '@/i18n/LocaleProvider';

const PAID_PLANS: readonly PlanId[] = PLAN_IDS.filter((id) => id !== 'free');

export interface SubscriptionEditFormProps {
  row: AdminSubscriptionRow;
  /** A user without a subscription is granted one (POST); otherwise it is edited (PATCH). */
  mode: 'grant' | 'edit';
  /** Called with the saved row once the server accepted the change. */
  onSaved: (row: AdminSubscriptionRow) => void;
}

/**
 * The editable half of the drawer: plan, end date (or "never expires"), a signed extension in
 * days, a usage reset and a note. Only what changed is sent, and contradictions (an end date
 * together with an extension, a date in the past) are reported before any request.
 */
export function SubscriptionEditForm({ row, mode, onSaved }: SubscriptionEditFormProps): ReactNode {
  const { t } = useI18n();
  const [values, setValues] = useState<SubscriptionFormValues>(() => formValuesFromRow(row));
  const [problem, setProblem] = useState<string | null>(null);
  const action = useAsyncAction();
  useSessionExpiryRedirect(action.error);
  const planOptions = useMemo(
    () => PAID_PLANS.map((id) => ({ value: id, label: t(PLAN_KEYS[id]) })),
    [t],
  );
  const patch = (next: Partial<SubscriptionFormValues>): void => {
    setValues((current) => ({ ...current, ...next }));
    setProblem(null);
    action.reset();
  };

  const submit = (): void => {
    const now = Date.now();
    if (mode === 'grant') {
      const built = buildGrantInput(row.userId, values, now);
      if (!built.ok) {
        setProblem(t(built.problem));
        return;
      }
      void action.run(() => grantSubscription(built.value)).then((saved) => {
        if (saved !== null) onSaved(saved);
      });
      return;
    }
    const built = buildUpdatePatch(values, row, now);
    if (!built.ok) {
      setProblem(t(built.problem));
      return;
    }
    if (built.value === null) {
      setProblem(t('billing.admin.form.nothingToSave'));
      return;
    }
    const body = built.value;
    void action.run(() => updateAdminSubscription(row.userId, body)).then((saved) => {
      if (saved !== null) onSaved(saved);
    });
  };

  const shownError = problem ?? (action.error ? describeBillingError(t, action.error) : null);
  return (
    <form
      noValidate
      className="space-y-3"
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
    >
      <Field label={t('billing.admin.form.plan')}>
        <Select
          value={values.planId}
          options={planOptions}
          disabled={action.pending}
          onChange={(event) => {
            patch({ planId: event.target.value as PlanId });
          }}
        />
      </Field>
      <Switch
        checked={values.isPermanent}
        onCheckedChange={(on) => {
          patch({ isPermanent: on });
        }}
        label={t('billing.admin.form.permanent')}
        description={t('billing.admin.form.permanent')}
        disabled={action.pending}
      />
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <Field label={t('billing.admin.form.endDate')}>
          <Input
            type="date"
            value={values.endDate}
            disabled={action.pending || values.isPermanent}
            onChange={(event) => {
              patch({ endDate: event.target.value });
            }}
          />
        </Field>
        {mode === 'edit' ? (
          <Field label={t('billing.admin.form.extend')} hint={t('billing.admin.form.extendHint')}>
            <Input
              inputMode="numeric"
              mono
              placeholder="30"
              value={values.extendDays}
              disabled={action.pending}
              onChange={(event) => {
                patch({ extendDays: event.target.value });
              }}
            />
          </Field>
        ) : null}
      </div>
      {mode === 'edit' ? (
        <label className="flex cursor-pointer items-center gap-2 text-sm text-text">
          <Checkbox
            checked={values.resetUsage}
            onCheckedChange={(on) => {
              patch({ resetUsage: on });
            }}
            label={t('billing.admin.form.resetUsage')}
            disabled={action.pending}
          />
          {t('billing.admin.form.resetUsage')}
        </label>
      ) : null}
      <Field label={t('billing.admin.form.note')}>
        <Input
          maxLength={200}
          value={values.note}
          disabled={action.pending}
          onChange={(event) => {
            patch({ note: event.target.value });
          }}
        />
      </Field>
      {shownError === null ? null : (
        <p role="alert" className="text-xs leading-5 text-danger">
          {shownError}
        </p>
      )}
      <Button
        type="submit"
        size="sm"
        variant="primary"
        loading={action.pending}
        loadingLabel={t('billing.settings.saving')}
      >
        {mode === 'grant' ? t('billing.admin.grant.submit') : t('billing.admin.form.save')}
      </Button>
    </form>
  );
}
