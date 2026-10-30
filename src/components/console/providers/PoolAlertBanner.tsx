'use client';

import type { ReactNode } from 'react';
import Link from 'next/link';
import { TriangleAlert } from 'lucide-react';
import { cn } from '@/components/ui/cn';
import { POOL_LEVEL_LABELS, describePoolAlert } from '@/components/console/credential-copy';
import { keysPageHref } from '@/components/console/credential-view';
import type { PoolAlert } from '@/components/console/types';

export interface PoolAlertBannerProps {
  alerts: readonly PoolAlert[] | undefined;
}

/**
 * Overview banner for providers whose key pool is running out.
 *
 * Renders nothing when every pool is fine - including a deployment that never sends
 * `poolAlerts` - so an upgrade cannot light up a screen by itself. The level is in words
 * ("Pool low" / "Pool depleted") and an icon, never colour alone; the region is a polite
 * live status so a refresh that adds an alert is announced without moving focus.
 */
export function PoolAlertBanner({ alerts }: PoolAlertBannerProps): ReactNode {
  if (!alerts || alerts.length === 0) return null;
  return (
    <section
      role="status"
      aria-live="polite"
      aria-label="Key pool alerts"
      className="rounded-card border border-warning/40 bg-[color:var(--warning-soft)] p-3"
    >
      <ul className="space-y-1.5">
        {alerts.map((alert) => (
          <li key={alert.providerId} className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <TriangleAlert
              size={14}
              aria-hidden="true"
              className={alert.level === 'depleted' ? 'text-danger' : 'text-warning'}
            />
            <span
              className={cn(
                'text-xs font-semibold',
                alert.level === 'depleted' ? 'text-danger' : 'text-warning',
              )}
            >
              {POOL_LEVEL_LABELS[alert.level]}
            </span>
            <span className="text-xs leading-5 text-text">{describePoolAlert(alert)}</span>
            <Link
              href={keysPageHref(alert.providerId)}
              aria-label={`Open the keys of ${alert.name}`}
              className="text-xs font-medium text-brand underline-offset-2 hover:underline"
            >
              Manage keys
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
