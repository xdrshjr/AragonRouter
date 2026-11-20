'use client';

import { useRef, useState, type ReactNode } from 'react';
import { runAgentProbe } from '@/components/console/api';
import {
  VERDICT_KEYS,
  VERDICT_TONES,
  applicablePlacement,
  recommendationKey,
} from '@/components/console/intelligence/probe-view';
import type {
  Placement,
  ProbeReport,
  ProbeShapeResult,
  ProbeTargetReport,
} from '@/components/console/intelligence/intelligence-types';
import { useIntelligenceToasts } from '@/components/console/intelligence/use-intelligence-toast';
import { useNow } from '@/components/console/use-now';
import { formatRelativeIn } from '@/components/console/time-copy';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Modal } from '@/components/ui/Modal';
import { useI18n } from '@/i18n/LocaleProvider';

export interface ProbePanelProps {
  modelId: string;
  /** The latest stored report for this model, if one was ever run. */
  report: ProbeReport | null;
  onReport: (report: ProbeReport) => void;
  /** Saves the placement at once; resolves to whether it was stored. */
  onApply: (placement: Placement) => Promise<boolean>;
}

/**
 * The compatibility check of one model (spec P2-6.2): a confirmed click sends two tiny requests
 * per real upstream and shows, per upstream, whether it took the default placement. Applying
 * the suggestion is its own click: the check never changes a setting by itself.
 */
export function ProbePanel({ modelId, report, onReport, onApply }: ProbePanelProps): ReactNode {
  const { t } = useI18n();
  const toasts = useIntelligenceToasts();
  const now = useNow();
  const [isConfirming, setIsConfirming] = useState(false);
  const [isRunning, setIsRunning] = useState(false);
  const controller = useRef<AbortController | null>(null);

  async function run(): Promise<void> {
    setIsConfirming(false);
    setIsRunning(true);
    controller.current = new AbortController();
    try {
      onReport(await runAgentProbe(modelId, controller.current.signal));
    } catch (cause) {
      toasts.failure(cause, 'intelligence.probe.failed', { model: modelId });
    } finally {
      setIsRunning(false);
    }
  }

  return (
    <section className="space-y-3" aria-labelledby="probe-heading">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 id="probe-heading" className="text-xs font-medium text-text">
          {t('intelligence.probe.title')}
        </h3>
        <Button
          size="sm"
          variant="secondary"
          loading={isRunning}
          loadingLabel={t('intelligence.probe.running')}
          onClick={() => {
            setIsConfirming(true);
          }}
        >
          {t('intelligence.probe.run')}
        </Button>
      </div>
      <p className="text-xs leading-5 text-muted">{t('intelligence.probe.hint')}</p>
      <div aria-live="polite">
        {report ? (
          <ReportView
            report={report}
            when={formatRelativeIn(t, new Date(report.at).toISOString(), now)}
            onApply={onApply}
          />
        ) : null}
      </div>
      <Modal
        open={isConfirming}
        onClose={() => {
          setIsConfirming(false);
        }}
        title={t('intelligence.probe.confirmTitle', { model: modelId })}
        description={t('intelligence.probe.confirmBody')}
        size="sm"
        footer={
          <>
            <Button
              size="sm"
              variant="secondary"
              onClick={() => {
                setIsConfirming(false);
              }}
            >
              {t('intelligence.probe.cancel')}
            </Button>
            <Button
              size="sm"
              onClick={() => {
                void run();
              }}
            >
              {t('intelligence.probe.confirm')}
            </Button>
          </>
        }
      >
        <p className="text-xs leading-5 text-muted">{t('intelligence.probe.confirmPool')}</p>
      </Modal>
    </section>
  );
}

function ShapeBadge({ label, result }: { label: string; result: ProbeShapeResult | null }): ReactNode {
  const { t } = useI18n();
  if (!result) {
    return (
      <Badge size="sm" tone="neutral">
        {label}: {t('intelligence.probe.notTried')}
      </Badge>
    );
  }
  return (
    <Badge size="sm" tone={VERDICT_TONES[result.verdict]}>
      {label}: {t(VERDICT_KEYS[result.verdict])}
      {result.status !== null ? ` · ${result.status}` : ''}
    </Badge>
  );
}

function TargetRow({ target }: { target: ProbeTargetReport }): ReactNode {
  const { t } = useI18n();
  const refusal = [target.shapes.tail_after_tool, target.shapes.system].find(
    (shape) => shape?.verdict === 'rejected' && shape.excerpt.length > 0,
  );
  return (
    <li className="space-y-1.5 rounded-md border border-border bg-surface-2 px-3 py-2">
      <div className="flex flex-wrap items-center gap-2">
        <span className="min-w-0 max-w-full truncate font-mono text-xs text-text">{target.label}</span>
        <Badge size="sm" tone="neutral">
          {target.protocol}
        </Badge>
      </div>
      <div className="flex flex-wrap items-center gap-1.5">
        <ShapeBadge label={t('intelligence.probe.shapeTail')} result={target.shapes.tail_after_tool} />
        <ShapeBadge label={t('intelligence.probe.shapeSystem')} result={target.shapes.system} />
      </div>
      {refusal ? (
        <p className="break-words font-mono text-[11px] leading-4 text-muted">{refusal.excerpt}</p>
      ) : null}
    </li>
  );
}

function ReportView({
  report,
  when,
  onApply,
}: {
  report: ProbeReport;
  when: string;
  onApply: ProbePanelProps['onApply'];
}): ReactNode {
  const { t } = useI18n();
  const [isApplying, setIsApplying] = useState(false);
  const placement = applicablePlacement(report.recommendation);
  return (
    <div className="space-y-2">
      <ul className="space-y-2">
        {report.targets.map((target, index) => (
          <TargetRow key={`${index}-${target.label}-${target.protocol}`} target={target} />
        ))}
      </ul>
      {report.skipped > 0 ? (
        <p className="text-[11px] leading-4 text-warning">
          {t('intelligence.probe.skipped', { count: report.skipped })}
        </p>
      ) : null}
      <p className="text-sm leading-6 text-text">{t(recommendationKey(report.recommendation))}</p>
      {placement ? (
        <Button
          size="sm"
          loading={isApplying}
          loadingLabel={t('intelligence.drawer.saving')}
          onClick={() => {
            setIsApplying(true);
            void onApply(placement).finally(() => {
              setIsApplying(false);
            });
          }}
        >
          {t('intelligence.probe.apply', { placement: t(`intelligence.placement.${placement}`) })}
        </Button>
      ) : null}
      <p className="text-[11px] leading-4 text-muted">{t('intelligence.probe.checkedAt', { when })}</p>
    </div>
  );
}
