'use client';

import type { ReactNode } from 'react';
import { FlaskConical } from 'lucide-react';
import { cn } from '@/components/ui/cn';
import { useI18n } from '@/i18n/LocaleProvider';

export interface MockBadgeProps {
  className?: string;
}

/**
 * The fixed "simulated payment" mark (spec 3.3 rule 5). It is the same words on the member's
 * cashier, the checkout summary and the order history, so nobody can mistake a demo order for
 * a charge: a dashed warning-tinted pill with an icon, readable in both themes.
 */
export function MockBadge({ className }: MockBadgeProps): ReactNode {
  const { t } = useI18n();
  return (
    <span
      data-testid="mock-badge"
      className={cn(
        'inline-flex items-center gap-1.5 rounded border border-dashed border-warning/60',
        'bg-[color:var(--warning-soft)] px-2 py-1 text-[11px] font-medium leading-4 text-text',
        className,
      )}
    >
      <FlaskConical size={12} aria-hidden="true" className="shrink-0 text-warning" />
      {t('billing.mock.badge')}
    </span>
  );
}
