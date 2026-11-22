'use client';

import type { ReactNode } from 'react';
import { Button } from '@/components/ui/Button';
import { ErrorState } from '@/components/ui/EmptyState';
import { LoadingBlock } from '@/components/ui/Spinner';
import { isUnauthorized, listAdminPlans } from '@/components/console/api';
import { useSessionExpiryRedirect } from '@/components/console/AuthGuard';
import { describeBillingError } from '@/components/console/billing/billing-copy';
import { PlanEditor } from '@/components/console/subscriptions/PlanEditor';
import { useAdminQuery } from '@/components/console/use-admin-query';
import { useI18n } from '@/i18n/LocaleProvider';

export interface PlansTabProps {
  version: number;
  /** Called after a plan was saved, so the overview behind the tab reads again. */
  onChanged: () => void;
}

/**
 * The "Plans" tab: the four fixed plans as editable cards. Prices and limits are data, not
 * code, so a change takes effect for everyone on that plan right away (limits) or for the
 * next purchase (price) - the server keeps the running orders and paid periods as they were.
 */
export function PlansTab({ version, onChanged }: PlansTabProps): ReactNode {
  const { t } = useI18n();
  const query = useAdminQuery((signal) => listAdminPlans(signal), [version]);
  useSessionExpiryRedirect(query.error);
  if (query.error !== null && !isUnauthorized(query.error)) {
    return (
      <ErrorState
        message={describeBillingError(t, query.error)}
        action={
          <Button size="sm" variant="secondary" onClick={query.refresh}>
            {t('billing.page.retry')}
          </Button>
        }
      />
    );
  }
  if (query.data === null) return <LoadingBlock label={t('billing.admin.plans.loading')} />;
  return (
    <div className="space-y-3">
      <p className="max-w-3xl text-xs leading-5 text-muted">{t('billing.admin.plans.intro')}</p>
      <div className="grid grid-cols-1 gap-3 xl:grid-cols-2">
        {query.data.map((plan) => (
          <PlanEditor
            key={plan.id}
            plan={plan}
            onSaved={onChanged}
          />
        ))}
      </div>
    </div>
  );
}
