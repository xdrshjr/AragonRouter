'use client';

import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { CreditCard, FlaskConical, PlugZap } from 'lucide-react';
import { Badge, type BadgeTone } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Card, CardTitle } from '@/components/ui/Card';
import { ErrorState } from '@/components/ui/EmptyState';
import { ConfirmDialog } from '@/components/ui/Modal';
import { LoadingBlock } from '@/components/ui/Spinner';
import { Switch } from '@/components/ui/Switch';
import { useToast } from '@/components/ui/Toast';
import { ChoiceGroup } from '@/components/console/media/ChoiceGroup';
import {
  getBillingConfig,
  getBillingOverview,
  isUnauthorized,
  testBillingConnection,
  updateBillingConfig,
  type ConnectionResult,
} from '@/components/console/api';
import { useSessionExpiryRedirect } from '@/components/console/AuthGuard';
import { describeBillingError } from '@/components/console/billing/billing-copy';
import { PaymentZpayFields } from '@/components/console/settings/PaymentZpayFields';
import {
  MISSING_FIELD_KEYS,
  ZPAY_CONFIRM_WORD,
  buildConfigPatch,
  formValuesOf,
  isLeavingZpay,
  isPaymentFormDirty,
  missingZpayFields,
  needsZpayConfirmation,
  validatePaymentForm,
  type PaymentFormValues,
} from '@/components/console/settings/payment-settings-form';
import { useAdminQuery, useAsyncAction } from '@/components/console/use-admin-query';
import { useI18n } from '@/i18n/LocaleProvider';
import type { MessageKey } from '@/i18n/types';

const CONNECTION_COPY: Readonly<Record<ConnectionResult, { key: MessageKey; tone: BadgeTone }>> = {
  reachable: { key: 'billing.settings.testReachable', tone: 'success' },
  bad_credentials: { key: 'billing.settings.testBadCredentials', tone: 'warning' },
  unreachable: { key: 'billing.settings.testUnreachable', tone: 'danger' },
};

/** Which confirmation is open: enabling real payment, or leaving it with orders in flight. */
type Pending = { kind: 'enable' } | { kind: 'leave'; inFlight: number } | null;

function ModeChoice({
  value,
  disabled,
  onChange,
}: {
  value: 'mock' | 'zpay';
  disabled: boolean;
  onChange: (mode: 'mock' | 'zpay') => void;
}): ReactNode {
  const { t } = useI18n();
  return (
    <ChoiceGroup
      label={t('billing.settings.mode')}
      value={value}
      disabled={disabled}
      columnsClass="grid-cols-1 sm:grid-cols-2"
      onChange={onChange}
      options={[
        {
          value: 'mock',
          content: (
            <span className="inline-flex items-center gap-1.5">
              <FlaskConical size={14} aria-hidden="true" className="text-warning" />
              {t('billing.settings.modeMock')}
            </span>
          ),
          description: t('billing.settings.modeMockHint'),
        },
        {
          value: 'zpay',
          content: (
            <span className="inline-flex items-center gap-1.5">
              <PlugZap size={14} aria-hidden="true" className="text-brand" />
              {t('billing.settings.modeZpay')}
            </span>
          ),
          description: t('billing.settings.modeZpayHint'),
        },
      ]}
    />
  );
}

/**
 * "Payment and subscriptions" on the settings page (spec 9.3), administrators only.
 *
 * Simulated payment is the default and says so with a warning; switching to real payment lists
 * what is still missing, then asks for the word `ZPAY`. The merchant secret is write-only: the
 * card shows its masked tail, and a typed replacement is cleared the moment the save succeeds.
 */
export function PaymentSettingsCard(): ReactNode {
  const { t } = useI18n();
  const toast = useToast();
  const query = useAdminQuery((signal) => getBillingConfig(signal), []);
  const config = query.data;
  const [values, setValues] = useState<PaymentFormValues>(() => formValuesOf(null));
  const [isReplacingKey, setIsReplacingKey] = useState(false);
  const [pending, setPending] = useState<Pending>(null);
  const [warnings, setWarnings] = useState<string[]>([]);
  const [testResult, setTestResult] = useState<ConnectionResult | null>(null);
  const save = useAsyncAction();
  const test = useAsyncAction();
  useSessionExpiryRedirect(query.error ?? save.error ?? test.error);

  useEffect(() => {
    setValues(formValuesOf(config));
    setIsReplacingKey(false);
  }, [config]);

  const errors = useMemo(() => validatePaymentForm(values), [values]);
  const missing = missingZpayFields(values, config);
  const isDirty = isPaymentFormDirty(values, config);
  const wantsZpay = values.paymentMode === 'zpay';
  const canSave =
    isDirty && Object.keys(errors).length === 0 && (!wantsZpay || missing.length === 0);

  const change = useCallback((patch: Partial<PaymentFormValues>) => {
    setValues((current) => ({ ...current, ...patch }));
  }, []);

  const { run: runSave } = save;
  const commit = useCallback(() => {
    void runSave(() => updateBillingConfig(buildConfigPatch(values, config))).then((saved) => {
      if (saved === null) return;
      setPending(null);
      setWarnings(saved.warnings);
      setTestResult(null);
      query.refresh();
      toast.push({ title: t('billing.settings.saved'), tone: 'success' });
    });
  }, [config, query, runSave, t, toast, values]);

  const requestSave = useCallback(() => {
    if (needsZpayConfirmation(values, config)) {
      save.reset();
      setPending({ kind: 'enable' });
      return;
    }
    if (!isLeavingZpay(values, config)) {
      commit();
      return;
    }
    void getBillingOverview()
      .catch(() => null)
      .then((overview) => {
        save.reset();
        setPending({ kind: 'leave', inFlight: overview?.pendingOrders ?? 0 });
      });
  }, [commit, config, save, values]);

  const { run: runTest } = test;
  const runConnectionTest = useCallback(() => {
    void runTest(() => testBillingConnection()).then((result) => {
      if (result !== null) setTestResult(result.result);
    });
  }, [runTest]);

  const failure = query.error !== null && !isUnauthorized(query.error) ? query.error : null;
  const busy = save.pending || test.pending;
  return (
    <Card>
      <CardTitle
        eyebrow={t('billing.settings.eyebrow')}
        description={t('billing.settings.description')}
      >
        <span className="inline-flex items-center gap-1.5">
          <CreditCard size={14} aria-hidden="true" className="text-brand" />
          {t('billing.settings.title')}
        </span>
      </CardTitle>
      {failure !== null ? (
        <div className="mt-3">
          <ErrorState
            compact
            message={describeBillingError(t, failure)}
            action={
              <Button size="sm" variant="secondary" onClick={query.refresh}>
                {t('billing.page.retry')}
              </Button>
            }
          />
        </div>
      ) : query.loading ? (
        <LoadingBlock label={t('billing.settings.loading')} />
      ) : (
        <div className="mt-3 space-y-4">
          <ModeChoice
            value={values.paymentMode}
            disabled={busy}
            onChange={(paymentMode) => {
              change({ paymentMode });
            }}
          />
          {values.paymentMode === 'mock' ? (
            <p
              role="status"
              className={
                'rounded-md border border-warning/40 bg-[color:var(--warning-soft)] px-3 py-2 ' +
                'text-xs leading-5 text-text'
              }
            >
              {t('billing.settings.mockWarning')}
            </p>
          ) : null}
          <PaymentZpayFields
            values={values}
            errors={errors}
            config={config}
            isInactive={!wantsZpay}
            disabled={busy}
            isReplacingKey={isReplacingKey}
            onReplaceKey={() => {
              setIsReplacingKey(true);
            }}
            onChange={change}
          />
          {wantsZpay && missing.length > 0 ? (
            <div
              role="status"
              className={
                'rounded-md border border-warning/40 px-3 py-2 text-xs leading-5 text-text'
              }
            >
              <p className="font-medium">{t('billing.settings.missingTitle')}</p>
              <ul className="mt-1 list-disc pl-4 text-muted">
                {missing.map((field) => (
                  <li key={field}>{t(MISSING_FIELD_KEYS[field])}</li>
                ))}
              </ul>
            </div>
          ) : null}
          <Switch
            checked={values.enforcement === 'on'}
            onCheckedChange={(on) => {
              change({ enforcement: on ? 'on' : 'off' });
            }}
            label={t('billing.settings.enforcement')}
            description={
              <span>
                <span className="block">{t('billing.settings.enforcement')}</span>
                <span className="block text-xs text-muted">
                  {t('billing.settings.enforcementHint')}
                </span>
              </span>
            }
            disabled={busy}
          />
          {warnings.includes('siteUrl_not_https') ? (
            <p role="status" className="text-xs leading-5 text-warning">
              {t('billing.settings.warnNotHttps')}
            </p>
          ) : null}
          {save.error !== null && pending === null ? (
            <p role="alert" className="text-xs leading-5 text-danger">
              {describeBillingError(t, save.error)}
            </p>
          ) : null}
          <div className="flex flex-wrap items-center gap-2">
            <Button
              size="sm"
              onClick={requestSave}
              disabled={!canSave}
              loading={save.pending}
              loadingLabel={t('billing.settings.saving')}
            >
              {t('billing.settings.save')}
            </Button>
            <Button
              size="sm"
              variant="secondary"
              onClick={runConnectionTest}
              disabled={isDirty || busy || config?.zpay.keyConfigured !== true}
              loading={test.pending}
              loadingLabel={t('billing.settings.testing')}
              title={isDirty ? t('billing.settings.saveFirst') : undefined}
            >
              {t('billing.settings.test')}
            </Button>
            <span aria-live="polite">
              {testResult === null ? null : (
                <Badge tone={CONNECTION_COPY[testResult].tone} dot>
                  {t(CONNECTION_COPY[testResult].key)}
                </Badge>
              )}
              {test.error === null ? null : (
                <span className="text-xs text-danger">{describeBillingError(t, test.error)}</span>
              )}
            </span>
          </div>
        </div>
      )}
      <ConfirmDialog
        open={pending?.kind === 'enable'}
        title={t('billing.settings.confirmEnableTitle')}
        description={t('billing.settings.confirmEnableBody')}
        confirmLabel={t('billing.settings.confirmEnableAction')}
        requireText={ZPAY_CONFIRM_WORD}
        busy={save.pending}
        error={save.error ? describeBillingError(t, save.error) : null}
        onConfirm={commit}
        onCancel={() => {
          setPending(null);
        }}
      />
      <ConfirmDialog
        open={pending?.kind === 'leave'}
        title={t('billing.settings.confirmLeaveTitle')}
        description={t('billing.settings.confirmLeaveBody', {
          count: pending?.kind === 'leave' ? pending.inFlight : 0,
        })}
        confirmLabel={t('billing.settings.confirmLeaveAction')}
        busy={save.pending}
        error={save.error ? describeBillingError(t, save.error) : null}
        onConfirm={commit}
        onCancel={() => {
          setPending(null);
        }}
      />
    </Card>
  );
}
