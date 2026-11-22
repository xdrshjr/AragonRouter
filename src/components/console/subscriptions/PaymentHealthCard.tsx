'use client';

import type { ReactNode } from 'react';
import Link from 'next/link';
import { TriangleAlert } from 'lucide-react';
import { Badge } from '@/components/ui/Badge';
import { Card } from '@/components/ui/Card';
import type { BillingOverview } from '@/components/console/api';
import { MockBadge } from '@/components/console/billing/MockBadge';
import {
  paymentHealthState,
  type GatewayState,
} from '@/components/console/subscriptions/health-state';
import { formatRelativeIn } from '@/components/console/time-copy';
import { useNow } from '@/components/console/use-now';
import { useI18n } from '@/i18n/LocaleProvider';
import type { MessageKey } from '@/i18n/types';

const SETTINGS_HREF = '/console/settings';

const GATEWAY_KEYS: Readonly<Record<GatewayState, MessageKey>> = {
  unknown: 'billing.health.gatewayUnknown',
  reachable: 'billing.health.gatewayReachable',
  unreachable: 'billing.health.gatewayUnreachable',
};

const GATEWAY_TONES = { unknown: 'neutral', reachable: 'success', unreachable: 'danger' } as const;

function Row({ label, children }: { label: string; children: ReactNode }): ReactNode {
  return (
    <div className="flex items-baseline justify-between gap-3 text-xs leading-5">
      <dt className="text-muted">{label}</dt>
      <dd className="min-w-0 text-right text-text">{children}</dd>
    </div>
  );
}

/**
 * The payment channel at a glance: whether callbacks arrive and whether the gateway answers.
 * It says "reachable", never "OK": credentials are only judged by the settings page's test.
 */
export function PaymentHealthCard({ overview }: { overview: BillingOverview }): ReactNode {
  const { t } = useI18n();
  const now = useNow();
  const state = paymentHealthState(overview);
  const at = (epoch: number | null): string =>
    epoch === null
      ? t('common.state.never')
      : formatRelativeIn(t, new Date(epoch).toISOString(), now);
  return (
    <Card className="min-w-0 space-y-2 p-3" data-testid="payment-health">
      <p className="label-caps">{t('billing.health.title')}</p>
      {state.mode === 'mock' ? (
        <div className="space-y-1.5">
          <MockBadge />
          <p className="text-[11px] leading-4 text-muted">{t('billing.health.mockHint')}</p>
        </div>
      ) : (
        <dl className="space-y-1">
          <Row label={t('billing.health.lastNotify')}>{at(state.lastNotifyAt)}</Row>
          <Row label={t('billing.health.gateway')}>
            <Badge tone={GATEWAY_TONES[state.gateway]} dot>
              {t(GATEWAY_KEYS[state.gateway])}
            </Badge>
          </Row>
          {state.gatewayAt === null ? null : (
            <Row label={t('billing.health.observed')}>{at(state.gatewayAt)}</Row>
          )}
          {state.lateSettled7d > 0 ? (
            <Row label={t('billing.health.lateSettled')}>{state.lateSettled7d}</Row>
          ) : null}
        </dl>
      )}
      {state.failReason === null ? null : (
        <p role="status" className="flex items-start gap-1.5 text-[11px] leading-4 text-warning">
          <TriangleAlert size={12} aria-hidden="true" className="mt-0.5 shrink-0" />
          <span className="min-w-0 break-words">
            {t('billing.health.failReason', { reason: state.failReason })}
          </span>
        </p>
      )}
      {state.showNoCallbackHint ? (
        <p className="text-[11px] leading-4 text-muted">{t('billing.health.noCallbackHint')}</p>
      ) : null}
      {state.mode === 'zpay' ? (
        <Link
          href={SETTINGS_HREF}
          className="inline-block text-[11px] font-medium text-brand underline-offset-2 hover:underline"
        >
          {t('billing.health.testConnection')}
        </Link>
      ) : null}
    </Card>
  );
}
