import type { ReactNode } from 'react';
import { Badge, type BadgeTone } from '@/components/ui/Badge';
import type { StatusTone } from '@/components/console/capabilities/capability-state';

const BADGE_TONES: Readonly<Record<StatusTone, BadgeTone>> = {
  success: 'success',
  warning: 'warning',
  danger: 'danger',
  neutral: 'neutral',
};

export interface StatusBadgeProps {
  tone: StatusTone;
  label: string;
  /** Spoken before the label ("Readiness"), so a state never rests on colour alone. */
  srPrefix?: string;
  icon?: ReactNode;
  title?: string;
  className?: string;
}

/**
 * A status pill with three signals: its colour, its visible word and, for assistive
 * technology, a spoken prefix. Every state of the capability console renders through it.
 */
export function StatusBadge({
  tone,
  label,
  srPrefix,
  icon,
  title,
  className,
}: StatusBadgeProps): ReactNode {
  return (
    <Badge tone={BADGE_TONES[tone]} title={title ?? label} className={className}>
      {icon}
      {srPrefix ? <span className="sr-only">{srPrefix}: </span> : null}
      {label}
    </Badge>
  );
}
