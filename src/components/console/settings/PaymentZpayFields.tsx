'use client';

import type { ReactNode } from 'react';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Checkbox } from '@/components/ui/Checkbox';
import { CopyButton } from '@/components/ui/CopyButton';
import { Field, Input } from '@/components/ui/Input';
import { Switch } from '@/components/ui/Switch';
import { PAY_TYPES, type BillingConfigView, type PayType } from '@/components/console/api';
import { PAY_TYPE_KEYS } from '@/components/console/billing/billing-copy';
import {
  previewNotifyUrl,
  type PaymentFormErrors,
  type PaymentFormValues,
} from '@/components/console/settings/payment-settings-form';
import { useI18n } from '@/i18n/LocaleProvider';

export interface PaymentZpayFieldsProps {
  values: PaymentFormValues;
  errors: PaymentFormErrors;
  config: BillingConfigView | null;
  /** Real payment is not the selected mode: the fields stay editable but say so. */
  isInactive: boolean;
  disabled: boolean;
  /** The operator asked to type a new secret even though one is stored. */
  isReplacingKey: boolean;
  onReplaceKey: () => void;
  onChange: (patch: Partial<PaymentFormValues>) => void;
}

/** The secret field: write-only. A stored secret shows only its masked tail and "Replace". */
function KeyField({
  values,
  config,
  disabled,
  isReplacingKey,
  onReplaceKey,
  onChange,
}: Pick<
  PaymentZpayFieldsProps,
  'values' | 'config' | 'disabled' | 'isReplacingKey' | 'onReplaceKey' | 'onChange'
>): ReactNode {
  const { t } = useI18n();
  const isStored = config?.zpay.keyConfigured === true;
  if (isStored && !isReplacingKey) {
    return (
      <Field label={t('billing.settings.key')}>
        <div className="flex flex-wrap items-center gap-2">
          <Badge tone="success" dot>
            {t('billing.settings.keySet')}
          </Badge>
          <span className="mono text-xs text-muted" data-testid="key-hint">
            {config?.zpay.keyHint ?? ''}
          </span>
          <Button size="sm" variant="ghost" disabled={disabled} onClick={onReplaceKey}>
            {t('billing.settings.keyReplace')}
          </Button>
        </div>
      </Field>
    );
  }
  return (
    <Field label={t('billing.settings.key')} hint={t('billing.settings.keyHint')}>
      <Input
        type="password"
        autoComplete="new-password"
        spellCheck={false}
        value={values.key}
        disabled={disabled}
        onChange={(event) => {
          onChange({ key: event.target.value });
        }}
      />
    </Field>
  );
}

function ChannelBoxes({
  values,
  error,
  disabled,
  onChange,
}: Pick<PaymentZpayFieldsProps, 'values' | 'disabled' | 'onChange'> & {
  error: string | null;
}): ReactNode {
  const { t } = useI18n();
  const toggle = (channel: PayType, on: boolean): void => {
    const next = on
      ? [...values.channels, channel]
      : values.channels.filter((entry) => entry !== channel);
    onChange({ channels: PAY_TYPES.filter((entry) => next.includes(entry)) });
  };
  return (
    <fieldset className="space-y-1.5" disabled={disabled}>
      <legend className="text-xs font-medium text-text">{t('billing.settings.channels')}</legend>
      <div className="flex flex-wrap gap-4">
        {PAY_TYPES.map((channel) => (
          <label key={channel} className="flex cursor-pointer items-center gap-2 text-sm text-text">
            <Checkbox
              checked={values.channels.includes(channel)}
              onCheckedChange={(on) => {
                toggle(channel, on);
              }}
              label={t(PAY_TYPE_KEYS[channel])}
            />
            {t(PAY_TYPE_KEYS[channel])}
          </label>
        ))}
      </div>
      {error === null ? null : (
        <p role="alert" className="text-xs text-danger">
          {error}
        </p>
      )}
    </fieldset>
  );
}

/**
 * The ZPay merchant block: gateway address, merchant id, the write-only secret, the public
 * site address, the read-only callback URL (with copy), channels, the callback re-check and the
 * order lifetime. Nothing here ever shows a stored secret.
 */
export function PaymentZpayFields(props: PaymentZpayFieldsProps): ReactNode {
  const { values, errors, config, isInactive, disabled, onChange } = props;
  const { t } = useI18n();
  const notifyUrl = previewNotifyUrl(values.siteUrl) || config?.notifyUrl || '';
  return (
    <fieldset
      disabled={disabled}
      aria-describedby={isInactive ? 'billing-zpay-inactive' : undefined}
      className={`space-y-3 rounded-md border border-border p-3 ${isInactive ? 'opacity-75' : ''}`}
    >
      <legend className="px-1 text-xs font-medium text-text">
        {t('billing.settings.zpayTitle')}
      </legend>
      {isInactive ? (
        <p id="billing-zpay-inactive" className="text-[11px] leading-4 text-muted">
          {t('billing.settings.zpayInactive')}
        </p>
      ) : null}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <Field
          label={t('billing.settings.apiUrl')}
          error={errors.apiUrl === undefined ? null : t(errors.apiUrl)}
        >
          <Input
            inputMode="url"
            autoComplete="off"
            placeholder="https://zpayz.cn"
            value={values.apiUrl}
            invalid={errors.apiUrl !== undefined}
            onChange={(event) => {
              onChange({ apiUrl: event.target.value });
            }}
          />
        </Field>
        <Field
          label={t('billing.settings.pid')}
          error={errors.pid === undefined ? null : t(errors.pid)}
        >
          <Input
            autoComplete="off"
            mono
            value={values.pid}
            invalid={errors.pid !== undefined}
            onChange={(event) => {
              onChange({ pid: event.target.value });
            }}
          />
        </Field>
        <KeyField
          values={values}
          config={config}
          disabled={disabled}
          isReplacingKey={props.isReplacingKey}
          onReplaceKey={props.onReplaceKey}
          onChange={onChange}
        />
        <Field
          label={t('billing.settings.siteUrl')}
          hint={t('billing.settings.siteUrlHint')}
          error={errors.siteUrl === undefined ? null : t(errors.siteUrl)}
        >
          <Input
            inputMode="url"
            autoComplete="off"
            placeholder="https://router.example.com"
            value={values.siteUrl}
            invalid={errors.siteUrl !== undefined}
            onChange={(event) => {
              onChange({ siteUrl: event.target.value });
            }}
          />
        </Field>
      </div>
      <Field label={t('billing.settings.notifyUrl')} hint={t('billing.settings.notifyHint')}>
        <Input
          readOnly
          mono
          value={notifyUrl}
          placeholder={t('billing.settings.notifyEmpty')}
          trailing={
            notifyUrl.length === 0 ? undefined : (
              <CopyButton value={notifyUrl} ariaLabel={t('billing.settings.notifyCopy')} />
            )
          }
        />
      </Field>
      <ChannelBoxes
        values={values}
        disabled={disabled}
        onChange={onChange}
        error={errors.channels === undefined ? null : t(errors.channels)}
      />
      <div className="flex flex-wrap items-center gap-x-6 gap-y-3">
        <Switch
          checked={values.verifyWithQuery}
          onCheckedChange={(on) => {
            onChange({ verifyWithQuery: on });
          }}
          label={t('billing.settings.verify')}
          description={t('billing.settings.verify')}
          disabled={disabled}
        />
        <Field
          label={t('billing.settings.ttl')}
          className="w-40"
          error={errors.orderTtlMinutes === undefined ? null : t(errors.orderTtlMinutes)}
        >
          <Input
            inputMode="numeric"
            mono
            value={values.orderTtlMinutes}
            invalid={errors.orderTtlMinutes !== undefined}
            onChange={(event) => {
              onChange({ orderTtlMinutes: event.target.value });
            }}
          />
        </Field>
      </div>
    </fieldset>
  );
}
