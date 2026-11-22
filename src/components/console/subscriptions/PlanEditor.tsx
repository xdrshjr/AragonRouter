'use client';

import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { Lock } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { Field, Input } from '@/components/ui/Input';
import { Select } from '@/components/ui/Select';
import { Switch } from '@/components/ui/Switch';
import { useToast } from '@/components/ui/Toast';
import {
  MODEL_TIERS,
  updateAdminPlan,
  type AdminPlan,
} from '@/components/console/api';
import { useSessionExpiryRedirect } from '@/components/console/AuthGuard';
import {
  PLAN_KEYS,
  TIER_KEYS,
  describeBillingError,
} from '@/components/console/billing/billing-copy';
import { formatCount } from '@/components/console/billing/billing-format';
import {
  buildPlanPatch,
  draftOf,
  isDraftDirty,
  validateDraft,
  type PlanDraft,
  type PlanDraftField,
} from '@/components/console/subscriptions/plan-form';
import { useAsyncAction } from '@/components/console/use-admin-query';
import { useI18n } from '@/i18n/LocaleProvider';
import type { MessageKey } from '@/i18n/types';

export interface PlanEditorProps {
  plan: AdminPlan;
  /** Called after the server stored a change, so the overview and the lists read again. */
  onSaved: (plan: AdminPlan) => void;
}

interface TextFieldSpec {
  field: PlanDraftField;
  label: MessageKey;
  hint?: MessageKey;
  mono?: boolean;
}

const IDENTITY_FIELDS: readonly TextFieldSpec[] = [
  { field: 'nameZh', label: 'billing.admin.plans.nameZh' },
  { field: 'nameEn', label: 'billing.admin.plans.nameEn' },
  { field: 'descriptionZh', label: 'billing.admin.plans.descriptionZh' },
  { field: 'descriptionEn', label: 'billing.admin.plans.descriptionEn' },
];

const LIMIT_FIELDS: readonly TextFieldSpec[] = [
  { field: 'monthlyRequestLimit', label: 'billing.admin.plans.requests', mono: true },
  { field: 'monthlyTokenLimit', label: 'billing.admin.plans.tokens', mono: true },
  { field: 'rpmLimit', label: 'billing.admin.plans.rpm', mono: true },
  { field: 'maxActiveKeys', label: 'billing.admin.plans.keys', mono: true },
  { field: 'mediaQuotaPct', label: 'billing.admin.plans.media', mono: true },
  { field: 'periodDays', label: 'billing.admin.plans.periodDays', mono: true },
];

/**
 * One plan as an editable card: copy in both languages, price in yuan, length, the model tier
 * it maps onto, the limits (`0` = no limit) and the two switches. The save button stays off
 * until something changed and is valid, and says how many subscribers the change reaches.
 * The free plan's price and "purchasable" flag are fixed by the server and shown locked.
 */
export function PlanEditor({ plan, onSaved }: PlanEditorProps): ReactNode {
  const { t } = useI18n();
  const toast = useToast();
  const isFree = plan.id === 'free';
  const [draft, setDraft] = useState<PlanDraft>(() => draftOf(plan));
  const action = useAsyncAction();
  useSessionExpiryRedirect(action.error);
  useEffect(() => {
    setDraft(draftOf(plan));
  }, [plan]);

  const errors = useMemo(() => validateDraft(draft, isFree), [draft, isFree]);
  const isValid = Object.keys(errors).length === 0;
  const isDirty = isDraftDirty(draft, plan);
  const set = (next: Partial<PlanDraft>): void => {
    setDraft((current) => ({ ...current, ...next }));
    action.reset();
  };
  const tierOptions = MODEL_TIERS.map((tier) => ({ value: tier, label: t(TIER_KEYS[tier]) }));

  const save = (): void => {
    void action.run(() => updateAdminPlan(plan.id, buildPlanPatch(draft, plan))).then((saved) => {
      if (saved === null) return;
      toast.push({ title: t('billing.admin.toast.planSaved'), tone: 'success' });
      onSaved(saved);
    });
  };

  const text = (spec: TextFieldSpec): ReactNode => {
    const error = errors[spec.field];
    return (
      <Field key={spec.field} label={t(spec.label)} error={error === undefined ? null : t(error)}>
        <Input
          mono={spec.mono}
          value={String(draft[spec.field])}
          invalid={error !== undefined}
          disabled={action.pending}
          onChange={(event) => {
            set({ [spec.field]: event.target.value } as Partial<PlanDraft>);
          }}
        />
      </Field>
    );
  };

  return (
    <Card className="space-y-3" role="region" aria-label={t(PLAN_KEYS[plan.id])}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-base font-semibold leading-6 text-text">{t(PLAN_KEYS[plan.id])}</h3>
        <span className="mono tabular text-[11px] text-muted">
          {t('billing.admin.plans.subscribers', { count: formatCount(plan.activeSubscribers) })}
        </span>
      </div>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">{IDENTITY_FIELDS.map(text)}</div>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <Field
          label={t('billing.admin.plans.price')}
          hint={isFree ? t('billing.admin.plans.freeLocked') : t('billing.admin.plans.priceHint')}
          error={errors.price === undefined ? null : t(errors.price)}
        >
          <Input
            mono
            inputMode="decimal"
            value={draft.price}
            readOnly={isFree}
            invalid={errors.price !== undefined}
            disabled={action.pending}
            leading={isFree ? <Lock size={12} aria-hidden="true" /> : undefined}
            title={isFree ? t('billing.admin.plans.freeLocked') : undefined}
            onChange={(event) => {
              set({ price: event.target.value });
            }}
          />
        </Field>
        <Field label={t('billing.admin.plans.tier')} hint={t('billing.admin.plans.tierHint')}>
          <Select
            value={draft.tier}
            options={tierOptions}
            disabled={action.pending}
            onChange={(event) => {
              set({ tier: event.target.value as PlanDraft['tier'] });
            }}
          />
        </Field>
      </div>
      <p className="text-[11px] leading-4 text-muted">{t('billing.admin.plans.limitsHint')}</p>
      <div className="grid grid-cols-2 gap-3 md:grid-cols-3">{LIMIT_FIELDS.map(text)}</div>
      <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
        <Switch
          checked={draft.highlight}
          onCheckedChange={(on) => {
            set({ highlight: on });
          }}
          label={t('billing.admin.plans.highlight')}
          description={t('billing.admin.plans.highlight')}
          disabled={action.pending}
        />
        <Switch
          checked={isFree ? false : draft.enabled}
          onCheckedChange={(on) => {
            set({ enabled: on });
          }}
          label={t('billing.admin.plans.enabled')}
          description={t('billing.admin.plans.enabled')}
          disabled={action.pending || isFree}
        />
      </div>
      {action.error === null ? null : (
        <p role="alert" className="text-xs leading-5 text-danger">
          {describeBillingError(t, action.error)}
        </p>
      )}
      <div
        className={
          'flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3'
        }
      >
        <p aria-live="polite" className="text-[11px] leading-4 text-muted">
          {isDirty ? t('billing.admin.plans.affects', { count: plan.activeSubscribers }) : ''}
        </p>
        <div className="flex items-center gap-2">
          <Button
            size="sm"
            variant="ghost"
            disabled={!isDirty || action.pending}
            onClick={() => {
              setDraft(draftOf(plan));
              action.reset();
            }}
          >
            {t('billing.admin.plans.reset')}
          </Button>
          <Button
            size="sm"
            variant="primary"
            disabled={!isDirty || !isValid}
            loading={action.pending}
            loadingLabel={t('billing.settings.saving')}
            onClick={save}
          >
            {t('billing.admin.plans.save')}
          </Button>
        </div>
      </div>
    </Card>
  );
}
