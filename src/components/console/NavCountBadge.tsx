import type { ReactNode } from 'react';
import { Badge } from '@/components/ui/Badge';
import { useI18n } from '@/i18n/LocaleProvider';

const DISPLAY_CAP = 99;

export interface NavCountBadgeProps {
  count: number;
}

/** A small count pill for a navigation item; renders nothing for zero. */
export function NavCountBadge({ count }: NavCountBadgeProps): ReactNode {
  const { t } = useI18n();
  if (count < 1) return null;
  const shown = count > DISPLAY_CAP ? `${DISPLAY_CAP}+` : String(count);
  return (
    <Badge
      tone="brand"
      mono
      className="ml-auto"
      role="img"
      aria-label={t('shell.inbox.waiting', { count })}
    >
      {shown}
    </Badge>
  );
}
