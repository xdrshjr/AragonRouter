'use client';

import type { ReactNode } from 'react';
import { Ban, CheckCircle2, Clock, PauseCircle, TriangleAlert, XCircle } from 'lucide-react';
import type { CredentialDto, CredentialState } from '@/components/console/capability-types';
import {
  credentialTone,
  describeCooldownNote,
  probeTone,
} from '@/components/console/capabilities/capability-state';
import {
  CREDENTIAL_STATE_KEYS,
  PROBE_KEYS,
  describeCooldownLeft,
  formatRelativeEpoch,
} from '@/components/console/capabilities/capability-copy';
import { StatusBadge } from '@/components/console/capabilities/StatusBadge';
import { formatLatency } from '@/components/console/format';
import { useI18n } from '@/i18n/LocaleProvider';

const GLYPHS: Readonly<Record<CredentialState, ReactNode>> = {
  available: <CheckCircle2 size={12} aria-hidden="true" />,
  cooling: <Clock size={12} aria-hidden="true" />,
  invalid: <XCircle size={12} aria-hidden="true" />,
  exhausted: <TriangleAlert size={12} aria-hidden="true" />,
  disabled: <PauseCircle size={12} aria-hidden="true" />,
  expired: <Ban size={12} aria-hidden="true" />,
};

export interface CredentialCellProps {
  credential: CredentialDto;
  now: number;
}

/**
 * The status of a key: word, glyph and colour, then what is going on under it. A cooling key
 * counts down; a key that is persistently bad but has served its cooldown says it is waiting
 * for a re-check, because the next real request will try it again (RV-2).
 */
export function CredentialStatusCell({ credential, now }: CredentialCellProps): ReactNode {
  const { t } = useI18n();
  const note = describeCooldownNote(credential, now);
  const isUntested = credential.state === 'available' && credential.lastCheckedAt === null;
  return (
    <div className="flex flex-col items-start gap-1">
      <StatusBadge
        tone={credentialTone(credential.state)}
        label={t(CREDENTIAL_STATE_KEYS[credential.state])}
        srPrefix={t('capability.credential.srStatus')}
        icon={GLYPHS[credential.state]}
        title={credential.lastError ?? undefined}
      />
      {note?.kind === 'cooling' ? (
        <span className="text-[11px] leading-4 text-muted">
          {describeCooldownLeft(t, note.minutes, note.seconds)}
        </span>
      ) : null}
      {note?.kind === 'awaitingRecheck' ? (
        <span className="text-[11px] leading-4 text-muted">
          {t('capability.credential.recheck')}
        </span>
      ) : null}
      {isUntested ? (
        <span className="text-[11px] leading-4 text-muted">
          {t('capability.credential.untested')}
        </span>
      ) : null}
    </div>
  );
}

/** The newest test of a key: its outcome, latency and age; `Never tested` before the first. */
export function CredentialLastCheck({ credential, now }: CredentialCellProps): ReactNode {
  const { t } = useI18n();
  if (credential.lastCheckedAt === null) {
    return <span className="text-xs text-muted">{t('capability.credential.neverTested')}</span>;
  }
  const outcome = credential.lastCheckOutcome;
  return (
    <div className="flex flex-col items-start gap-1">
      {outcome !== null ? (
        <StatusBadge
          tone={probeTone(outcome)}
          label={t(PROBE_KEYS[outcome].label)}
          srPrefix={t('capability.credential.srLastCheck')}
        />
      ) : null}
      <span className="tabular text-[11px] leading-4 text-muted">
        {credential.lastCheckLatencyMs !== null
          ? `${formatLatency(credential.lastCheckLatencyMs)} · `
          : ''}
        {formatRelativeEpoch(t, credential.lastCheckedAt, now)}
      </span>
    </div>
  );
}
