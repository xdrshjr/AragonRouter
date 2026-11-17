'use client';

import type { ReactNode } from 'react';
import { CheckCircle2, CircleHelp, TriangleAlert, X, XCircle } from 'lucide-react';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { cn } from '@/components/ui/cn';
import type { ProbeOutcome } from '@/components/console/capability-types';
import {
  probeTone,
  type StatusTone,
} from '@/components/console/capabilities/capability-state';
import { PROBE_KEYS, isKeyOnlyProbe } from '@/components/console/capabilities/capability-copy';
import { StatusBadge } from '@/components/console/capabilities/StatusBadge';
import { formatLatency } from '@/components/console/format';
import { useI18n } from '@/i18n/LocaleProvider';

const FRAME_CLASSES: Readonly<Record<StatusTone, string>> = {
  success: 'border-brand/40 bg-[color:var(--brand-soft)]',
  warning: 'border-warning/40 bg-[color:var(--warning-soft)]',
  danger: 'border-danger/40 bg-[color:var(--danger-soft)]',
  neutral: 'border-border bg-surface-2',
};

const GLYPHS: Readonly<Record<StatusTone, ReactNode>> = {
  success: <CheckCircle2 size={12} aria-hidden="true" />,
  warning: <TriangleAlert size={12} aria-hidden="true" />,
  danger: <XCircle size={12} aria-hidden="true" />,
  neutral: <CircleHelp size={12} aria-hidden="true" />,
};

export interface TestResultCardProps {
  outcome: ProbeOutcome;
  /** The upstream's preset: a passing probe of an ARK preset only proves the key. */
  presetId?: string;
  latencyMs?: number | null;
  /** The egress node the call went through, when it went through an airport. */
  nodeName?: string | null;
  /** The redacted reason the upstream gave; folded away until asked for. */
  reason?: string | null;
  /** What was tested (a credential label), shown as the card's heading. */
  subject?: string;
  onDismiss?: () => void;
}

type HeadingProps = Pick<
  TestResultCardProps,
  'outcome' | 'latencyMs' | 'nodeName' | 'subject' | 'onDismiss'
>;

/** Badge, latency, egress node and dismiss button: the top line of the card. */
function CardHeading({
  outcome,
  latencyMs,
  nodeName,
  subject,
  onDismiss,
}: HeadingProps): ReactNode {
  const { t } = useI18n();
  const tone = probeTone(outcome);
  return (
    <div className="flex flex-wrap items-center gap-2">
      {subject ? <span className="text-xs font-medium text-text">{subject}</span> : null}
      <StatusBadge
        tone={tone}
        label={t(PROBE_KEYS[outcome].label)}
        srPrefix={t('capability.probe.srPrefix')}
        icon={GLYPHS[tone]}
      />
      {latencyMs !== null && latencyMs !== undefined ? (
        <Badge tone="neutral" mono>
          {formatLatency(latencyMs)}
        </Badge>
      ) : null}
      {nodeName ? (
        <span className="text-[11px] leading-4 text-muted">
          {t('capability.probe.viaNode', { node: nodeName })}
        </span>
      ) : null}
      {onDismiss ? (
        <Button
          size="icon"
          variant="ghost"
          className="ml-auto h-6 w-6"
          aria-label={t('capability.probe.dismiss')}
          onClick={onDismiss}
        >
          <X size={12} aria-hidden="true" />
        </Button>
      ) : null}
    </div>
  );
}

/**
 * The result of a probe or a live test: not a tick or a cross but a diagnosis. A badge, one
 * sentence of what it means, the next step, the latency and the egress node, and the
 * redacted upstream reason behind a disclosure. It is a polite live region, so the result is
 * announced when it lands.
 */
export function TestResultCard({
  outcome,
  presetId,
  latencyMs = null,
  nodeName = null,
  reason = null,
  subject,
  onDismiss,
}: TestResultCardProps): ReactNode {
  const { t } = useI18n();
  const copy = PROBE_KEYS[outcome];
  const showsKeyOnlyNote = outcome === 'ok' && presetId !== undefined && isKeyOnlyProbe(presetId);
  return (
    <section
      role="status"
      aria-live="polite"
      className={cn('space-y-2 rounded-md border p-3 text-sm', FRAME_CLASSES[probeTone(outcome)])}
    >
      <CardHeading
        outcome={outcome}
        latencyMs={latencyMs}
        nodeName={nodeName}
        subject={subject}
        onDismiss={onDismiss}
      />
      <p className="text-text">{t(copy.diagnosis)}</p>
      <p className="text-xs leading-5 text-muted">
        <span className="font-medium text-text">{t('capability.probe.nextLabel')}</span>{' '}
        {t(copy.next)}
      </p>
      {showsKeyOnlyNote ? (
        <p className="text-xs leading-5 text-muted">{t('capability.probe.keyOnlyNote')}</p>
      ) : null}
      {reason ? (
        <details className="text-xs leading-5 text-muted">
          <summary className="cursor-pointer select-none text-text">
            {t('capability.probe.reason')}
          </summary>
          <pre className="mono mt-1 max-h-32 overflow-auto whitespace-pre-wrap break-words">
            {reason}
          </pre>
        </details>
      ) : null}
    </section>
  );
}
