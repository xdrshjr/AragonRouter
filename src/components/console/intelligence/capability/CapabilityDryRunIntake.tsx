'use client';

import type { ReactNode } from 'react';
import { ApiError } from '@/components/console/api';
import {
  INTAKE_KIND_KEYS,
  askFastFailureKey,
} from '@/components/console/intelligence/capability/capability-copy';
import {
  DRY_RUN_ASK_FAST_TEXT_MAX,
  type DryRunIntake,
} from '@/components/console/intelligence/capability/capability-types';
import { describeFailure } from '@/components/console/intelligence/use-intelligence-toast';
import { CAPABILITY_NAME_KEYS } from '@/components/console/media/media-copy';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { useI18n } from '@/i18n/LocaleProvider';
import type { Translate } from '@/i18n/types';

/** The human sentence for a failed trial: by stable code first, then the server's wording. */
export function describeAskFastFailure(t: Translate, cause: unknown): string {
  if (cause instanceof ApiError) {
    const key = askFastFailureKey(cause.code, cause.status);
    if (key !== null) return t(key);
  }
  const reason = describeFailure(t, cause);
  return reason.length > 0 ? reason : t('intelligence.capability.askFastFailed');
}

export interface AskFastButtonProps {
  canRun: boolean;
  isRunning: boolean;
  onRun: () => void;
}

/** The trial button with its cost note; disabled with a spinner while a run is pending. */
export function AskFastButton({ canRun, isRunning, onRun }: AskFastButtonProps): ReactNode {
  const { t } = useI18n();
  return (
    <div className="space-y-1.5" data-ask-fast="true">
      <Button
        variant="secondary"
        className="min-h-10"
        disabled={!canRun}
        loading={isRunning}
        loadingLabel={t('intelligence.capability.askFastRunning')}
        onClick={onRun}
      >
        {t('intelligence.capability.askFastRun')}
      </Button>
      <p className="text-xs leading-5 text-muted">
        {t('intelligence.capability.askFastNote', { max: DRY_RUN_ASK_FAST_TEXT_MAX })}
      </p>
    </div>
  );
}

/** What the real fast model made of the text: verdict, capabilities, note, time, envelope. */
export function IntakeResultBlock({ intake }: { intake: DryRunIntake }): ReactNode {
  const { t } = useI18n();
  return (
    <section
      aria-label={t('intelligence.capability.intakeResultTitle')}
      className="space-y-2 rounded-md border border-border px-3 py-3"
      data-dry-run-intake={intake.kind}
    >
      <h3 className="text-xs font-medium text-text">
        {t('intelligence.capability.intakeResultTitle')}
      </h3>
      <p className="text-sm text-text">
        <span className="text-muted">{t('intelligence.capability.intakeKind')}: </span>
        {t(INTAKE_KIND_KEYS[intake.kind])}
      </p>
      <p className="flex flex-wrap items-center gap-1.5 text-sm text-text">
        <span className="text-muted">{t('intelligence.capability.intakeNeeds')}:</span>
        {intake.needs.length === 0 ? (
          <span className="text-muted">{t('intelligence.capability.listNone')}</span>
        ) : (
          intake.needs.map((id) => <Badge key={id}>{t(CAPABILITY_NAME_KEYS[id])}</Badge>)
        )}
      </p>
      <IntakeNote intake={intake} />
      <p className="tabular text-[11px] text-muted">
        {t('intelligence.capability.intakeLatency', { ms: intake.latencyMs })}
      </p>
      {intake.envelope === null ? (
        <p className="text-xs text-muted">{t('intelligence.capability.intakeNoEnvelope')}</p>
      ) : (
        <>
          <p className="text-xs font-medium text-text">
            {t('intelligence.capability.intakeEnvelope')}
          </p>
          <pre
            tabIndex={0}
            aria-label={t('intelligence.capability.intakeEnvelope')}
            className={
              'mono max-h-72 select-all overflow-auto whitespace-pre-wrap break-words ' +
              'rounded-md border border-border bg-surface-2 p-3 text-[11px] leading-5 ' +
              'text-text focus-visible:outline focus-visible:outline-2 ' +
              'focus-visible:outline-brand'
            }
          >
            {intake.envelope}
          </pre>
        </>
      )}
    </section>
  );
}

function IntakeNote({ intake }: { intake: DryRunIntake }): ReactNode {
  const { t } = useI18n();
  const none = t('intelligence.capability.intakeNoteNone');
  const rejected = t('intelligence.capability.intakeNoteRejected');
  let body: ReactNode = <span className="text-muted">{none}</span>;
  if (intake.noteRejected) body = <span className="text-warning">{rejected}</span>;
  else if (intake.note !== null) body = <span className="break-words">{intake.note}</span>;
  return (
    <p className="text-sm text-text" data-intake-note={intake.noteRejected ? 'rejected' : 'ok'}>
      <span className="text-muted">{t('intelligence.capability.intakeNote')}: </span>
      {body}
    </p>
  );
}
