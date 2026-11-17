'use client';

import { useId, useState, type ReactNode } from 'react';
import {
  CheckCircle2,
  ChevronDown,
  CircleDashed,
  PauseCircle,
  TriangleAlert,
  XCircle,
} from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { cn } from '@/components/ui/cn';
import type { Readiness, ReadinessState } from '@/components/console/capability-types';
import {
  describeReadiness,
  isReadinessReason,
  readinessParams,
  type NextActionKind,
} from '@/components/console/capabilities/capability-state';
import {
  NEXT_ACTION_KEYS,
  READINESS_LABEL_KEYS,
  READINESS_REASON_KEYS,
} from '@/components/console/capabilities/capability-copy';
import { StatusBadge } from '@/components/console/capabilities/StatusBadge';
import { useI18n } from '@/i18n/LocaleProvider';

const GLYPHS: Readonly<Record<ReadinessState, ReactNode>> = {
  off: <PauseCircle size={12} aria-hidden="true" />,
  no_provider: <CircleDashed size={12} aria-hidden="true" />,
  no_credential: <CircleDashed size={12} aria-hidden="true" />,
  down: <XCircle size={12} aria-hidden="true" />,
  degraded: <TriangleAlert size={12} aria-hidden="true" />,
  ready: <CheckCircle2 size={12} aria-hidden="true" />,
};

export interface ReadinessDetailProps {
  readiness: Readiness;
  /** The "next step" button; without it the detail is explanation only. */
  onAction?: (kind: NextActionKind) => void;
  id?: string;
}

/** The explanation behind a readiness badge: why, and what to do next. */
export function ReadinessDetail({ readiness, onAction, id }: ReadinessDetailProps): ReactNode {
  const { t } = useI18n();
  const view = describeReadiness(readiness);
  const nextAction = view.nextAction;
  const reasonKey = isReadinessReason(readiness.reason)
    ? READINESS_REASON_KEYS[readiness.reason]
    : READINESS_LABEL_KEYS[readiness.state];
  return (
    <div id={id} className="mt-1.5 space-y-1.5 text-xs leading-5 text-muted">
      <p>{t(reasonKey, readinessParams(readiness))}</p>
      {nextAction !== null && onAction ? (
        <Button
          size="sm"
          variant="secondary"
          onClick={() => {
            onAction(nextAction);
          }}
        >
          {t(NEXT_ACTION_KEYS[nextAction])}
        </Button>
      ) : null}
    </div>
  );
}

export interface ReadinessBadgeProps {
  readiness: Readiness;
  onAction?: (kind: NextActionKind) => void;
  /** Open the explanation on first render (tests, and rows that need it at a glance). */
  defaultExpanded?: boolean;
}

/**
 * The six-state readiness badge of spec 3.2: colour, word and spoken prefix, and a click that
 * expands the reason with the next-step button. A `degraded` pool whose keys are all waiting
 * for a re-check says so beside the badge (RV-2): that is what `down` turns into at the end
 * of its cooldown, and the next real request will try the keys again.
 */
export function ReadinessBadge({
  readiness,
  onAction,
  defaultExpanded = false,
}: ReadinessBadgeProps): ReactNode {
  const { t } = useI18n();
  const [isExpanded, setIsExpanded] = useState(defaultExpanded);
  const panelId = useId();
  const view = describeReadiness(readiness);
  return (
    <div className="min-w-0">
      <button
        type="button"
        aria-expanded={isExpanded}
        aria-controls={panelId}
        onClick={() => {
          setIsExpanded((current) => !current);
        }}
        className={cn(
          'inline-flex max-w-full items-center gap-1 rounded text-left',
          'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2',
          'focus-visible:outline-brand',
        )}
      >
        <StatusBadge
          tone={view.tone}
          label={t(READINESS_LABEL_KEYS[view.state])}
          srPrefix={t('capability.readiness.srPrefix')}
          icon={GLYPHS[view.state]}
        />
        <ChevronDown
          size={12}
          aria-hidden="true"
          className={cn('shrink-0 text-muted transition-transform', isExpanded && 'rotate-180')}
        />
      </button>
      {view.isAwaitingRecheck ? (
        <p className="mt-1 text-[11px] leading-4 text-muted">
          {t('capability.readiness.waitingRecheck')}
        </p>
      ) : null}
      {isExpanded ? (
        <ReadinessDetail id={panelId} readiness={readiness} onAction={onAction} />
      ) : null}
    </div>
  );
}
