'use client';

import type { ReactNode } from 'react';
import { AlertTriangle, Check, X } from 'lucide-react';
import { Badge } from '@/components/ui/Badge';
import { readinessCheckLabel, READINESS_LEVEL_KEYS } from '@/components/console/skills/skills-copy';
import { useI18n } from '@/i18n/LocaleProvider';

/** The report shape both the list DTO and the shared module produce. */
export interface ReadinessReportLike {
  level: 'ready' | 'advisory' | 'weak';
  checks: readonly { id: string; ok: boolean; detail: string }[];
}

export interface ReadinessChecklistProps {
  report: ReadinessReportLike;
  /** A `weak` skill gets one sentence of explanation; it is never a block (spec E §4.3.2). */
  showWeakHint?: boolean;
  className?: string;
}

const LEVEL_TONES = {
  ready: 'success',
  advisory: 'warning',
  weak: 'danger',
} as const;

/**
 * The six readiness checks, as a list a person can act on (spec E §4.3.1).
 *
 * It renders a report; it never computes one. The rules live in `@/shared/skills/readiness`, so
 * the editor (which computes locally) and the drawer (which reads the server's answer) show the
 * same six rows even though they get them from different places.
 */
export function ReadinessChecklist({
  report,
  showWeakHint = false,
  className = '',
}: ReadinessChecklistProps): ReactNode {
  const { t } = useI18n();
  return (
    <div className={`space-y-2 ${className}`.trimEnd()}>
      <div className="flex flex-wrap items-center gap-2">
        <Badge tone={LEVEL_TONES[report.level]} dot>
          {t(READINESS_LEVEL_KEYS[report.level])}
        </Badge>
        <span className="text-[11px] leading-4 text-muted">{t('skill.readiness.title')}</span>
      </div>
      <ul className="divide-y divide-border">
        {report.checks.map((check) => (
          /* The sentence is localized; the machine detail (`1432 / 1400`, `heading, 3`) stays a
             tooltip on the row, because it is evidence and not prose (spec E §4.3.1). */
          <li
            key={check.id}
            title={check.detail}
            className="flex items-start justify-between gap-2 py-1.5"
          >
            <div className="flex min-w-0 items-start gap-1.5">
              {check.ok ? (
                <Check size={13} aria-hidden="true" className="mt-0.5 shrink-0 text-brand" />
              ) : (
                <X size={13} aria-hidden="true" className="mt-0.5 shrink-0 text-danger" />
              )}
              <span className="text-xs leading-5 text-text">{readinessCheckLabel(t, check.id)}</span>
            </div>
            <span className="shrink-0 text-[11px] leading-5 text-muted">
              {check.ok ? t('skill.readiness.pass') : t('skill.readiness.fail')}
            </span>
          </li>
        ))}
      </ul>
      {showWeakHint && report.level === 'weak' ? (
        <p role="status" className="flex items-start gap-1.5 text-[11px] leading-4 text-muted">
          <AlertTriangle size={12} aria-hidden="true" className="mt-0.5 shrink-0 text-warning" />
          {t('skill.readiness.weakHint')}
        </p>
      ) : null}
    </div>
  );
}
