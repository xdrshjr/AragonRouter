'use client';

import type { ReactNode } from 'react';
import Link from 'next/link';
import { TriangleAlert } from 'lucide-react';
import { cn } from '@/components/ui/cn';
import { keysPageHref } from '@/components/console/credential-view';
import { capabilityName } from '@/components/console/media/media-copy';
import { CONSOLE_BASE_PATH } from '@/components/console/nav';
import type { PoolAlert } from '@/components/console/types';
import { useI18n } from '@/i18n/LocaleProvider';
import type { Translate } from '@/i18n/types';

export interface PoolAlertBannerProps {
  alerts: readonly PoolAlert[] | undefined;
}

/** The capabilities page has no deep link to one upstream, so a media alert opens the page. */
const CAPABILITIES_HREF = `${CONSOLE_BASE_PATH}/capabilities`;

interface AlertTarget {
  /** The pool as the sentence names it: the upstream and, for a media pool, its capability. */
  displayName: string;
  href: string;
  linkText: string;
  linkLabel: string;
}

/** Where a pool lives decides its name, its link and the words of the link. */
function targetOf(t: Translate, alert: PoolAlert): AlertTarget {
  if (alert.capabilityId === undefined) {
    return {
      displayName: alert.name,
      href: keysPageHref(alert.providerId),
      linkText: t('overview.poolAlert.manageKeys'),
      linkLabel: t('overview.poolAlert.openKeys', { name: alert.name }),
    };
  }
  const displayName = t('overview.poolAlert.upstreamName', {
    name: alert.name,
    capability: capabilityName(t, alert.capabilityId),
  });
  return {
    displayName,
    href: CAPABILITIES_HREF,
    linkText: t('overview.poolAlert.manageUpstream'),
    linkLabel: t('overview.poolAlert.openUpstream', { name: displayName }),
  };
}

function describeAlert(t: Translate, alert: PoolAlert, name: string): string {
  if (alert.level === 'depleted') return t('overview.poolAlert.depletedDetail', { name });
  return t('overview.poolAlert.lowDetail', {
    name,
    usable: alert.usable,
    enabled: alert.enabled,
  });
}

/** An LLM provider and a media upstream live in different id spaces, so the key says which. */
const alertKey = (alert: PoolAlert): string =>
  alert.capabilityId === undefined ? alert.providerId : `${alert.capabilityId}:${alert.providerId}`;

/**
 * Overview banner for pools that are running out of keys: LLM providers and media upstreams.
 *
 * Renders nothing when every pool is fine - including a deployment that never sends
 * `poolAlerts` - so an upgrade cannot light up a screen by itself. The level is in words
 * ("Pool low" / "Pool depleted") and an icon, never colour alone; the region is a polite
 * live status so a refresh that adds an alert is announced without moving focus.
 */
export function PoolAlertBanner({ alerts }: PoolAlertBannerProps): ReactNode {
  const { t } = useI18n();
  if (!alerts || alerts.length === 0) return null;
  return (
    <section
      role="status"
      aria-live="polite"
      aria-label={t('overview.poolAlert.region')}
      className="rounded-card border border-warning/40 bg-[color:var(--warning-soft)] p-3"
    >
      <ul className="space-y-1.5">
        {alerts.map((alert) => {
          const target = targetOf(t, alert);
          const isDepleted = alert.level === 'depleted';
          return (
            <li key={alertKey(alert)} className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <TriangleAlert
                size={14}
                aria-hidden="true"
                className={isDepleted ? 'text-danger' : 'text-warning'}
              />
              <span
                className={cn('text-xs font-semibold', isDepleted ? 'text-danger' : 'text-warning')}
              >
                {t(isDepleted ? 'overview.poolAlert.depleted' : 'overview.poolAlert.low')}
              </span>
              <span className="text-xs leading-5 text-text">
                {describeAlert(t, alert, target.displayName)}
              </span>
              <Link
                href={target.href}
                aria-label={target.linkLabel}
                className="text-xs font-medium text-brand underline-offset-2 hover:underline"
              >
                {target.linkText}
              </Link>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
