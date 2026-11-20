'use client';

import { RotateCcw } from 'lucide-react';
import type { ReactNode } from 'react';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import type { BreakerInfo } from '@/components/console/intelligence/intelligence-types';
import {
  breakerRemainingMs,
  formatCountdown,
} from '@/components/console/intelligence/intelligence-view';
import { useNow } from '@/components/console/use-now';
import { useI18n } from '@/i18n/LocaleProvider';

export interface BreakerBadgeProps {
  breaker: BreakerInfo | null;
  /** Clock override (tests); by default the badge ticks its own clock while the breaker is open. */
  now?: number;
  resetting?: boolean;
  /** Omit to render the badge without the reset button. */
  onReset?: () => void;
}

/** Closed, open (with the retry countdown) or probing, plus the reset button while not closed. */
export function BreakerBadge({ breaker, now, resetting = false, onReset }: BreakerBadgeProps): ReactNode {
  const { t } = useI18n();
  const clock = useNow(breaker?.state === 'open' ? 1000 : 60_000);
  const state = breaker?.state ?? 'closed';
  const remaining = breakerRemainingMs(breaker, now ?? clock);
  const label =
    state === 'closed'
      ? t('intelligence.breaker.closed')
      : state === 'open'
        ? t('intelligence.breaker.open')
        : t('intelligence.breaker.halfOpen');
  return (
    <div className="flex flex-wrap items-center gap-2" role="status">
      <Badge tone={state === 'closed' ? 'success' : state === 'open' ? 'danger' : 'warning'} dot>
        {label}
      </Badge>
      {remaining > 0 ? (
        <span className="tabular text-xs text-muted">
          {t('intelligence.breaker.retryIn', { time: formatCountdown(remaining) })}
        </span>
      ) : null}
      {state !== 'closed' && onReset ? (
        <Button
          size="sm"
          variant="secondary"
          loading={resetting}
          loadingLabel={t('common.state.working')}
          leftIcon={<RotateCcw size={12} aria-hidden="true" />}
          onClick={onReset}
        >
          {t('intelligence.breaker.reset')}
        </Button>
      ) : null}
    </div>
  );
}
