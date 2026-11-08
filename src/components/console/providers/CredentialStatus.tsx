'use client';

import type { ReactNode } from 'react';
import { Ban, CheckCircle2, CircleDashed, Clock, PauseCircle, TriangleAlert } from 'lucide-react';
import { Badge, type BadgeTone } from '@/components/ui/Badge';
import { Spinner } from '@/components/ui/Spinner';
import {
  CREDIT_UNVERIFIED_BADGE,
  CREDIT_UNVERIFIED_HINT,
} from '@/components/console/credential-copy';
import type { QueueItemState } from '@/components/console/credential-test-queue';
import {
  describeCooldownNote,
  describeCredentialStatus,
  describeProbeCoverage,
  isInconclusiveCheck,
  type CredentialGlyph,
  type CredentialTone,
} from '@/components/console/credential-view';
import type { CredentialProbeResult, CredentialPublic } from '@/components/console/types';

const GLYPHS: Record<CredentialGlyph, ReactNode> = {
  check: <CheckCircle2 size={12} aria-hidden="true" />,
  dash: <CircleDashed size={12} aria-hidden="true" />,
  clock: <Clock size={12} aria-hidden="true" />,
  alert: <TriangleAlert size={12} aria-hidden="true" />,
  ban: <Ban size={12} aria-hidden="true" />,
  pause: <PauseCircle size={12} aria-hidden="true" />,
};

const TONES: Record<CredentialTone, BadgeTone> = {
  success: 'success',
  neutral: 'neutral',
  warning: 'warning',
  danger: 'danger',
};

export interface CredentialStatusProps {
  credential: CredentialPublic;
  now: number;
  /** Set while this key is waiting in, or being probed by, the test queue. */
  queueState?: Extract<QueueItemState, 'queued' | 'testing'>;
  /** The newest probe answer held in this tab, if any (both legs included). */
  latest?: Pick<CredentialProbeResult, 'inconclusive' | 'decidedBy' | 'legs'> | null;
}

/** The status cell: word + glyph + tone, a queue overlay, and the unverified markers. */
export function CredentialStatus({
  credential,
  now,
  queueState,
  latest = null,
}: CredentialStatusProps): ReactNode {
  const status = describeCredentialStatus(credential, now);
  const note = describeCooldownNote(credential, now);
  const inconclusive = isInconclusiveCheck(credential, latest);
  // The check passed, but nothing in it proved the key can still buy a token.
  const unverified =
    !inconclusive && latest !== null && describeProbeCoverage(latest) === 'connectivity';
  return (
    <div className="flex flex-col items-start gap-1">
      <div className="flex flex-wrap items-center gap-1">
        <Badge tone={TONES[status.tone]} title={status.detail ?? undefined}>
          {GLYPHS[status.glyph]}
          {status.label}
        </Badge>
        {inconclusive ? (
          <Badge
            tone="neutral"
            title="This provider does not offer /v1/models, so the key could not be verified."
          >
            Inconclusive
          </Badge>
        ) : null}
        {unverified ? (
          <Badge tone="neutral" title={CREDIT_UNVERIFIED_HINT}>
            {CREDIT_UNVERIFIED_BADGE}
          </Badge>
        ) : null}
      </div>
      {queueState ? (
        <span
          className="flex items-center gap-1 text-[11px] leading-4 text-info"
          role="status"
        >
          {queueState === 'testing' ? <Spinner size={11} label={null} /> : null}
          {queueState === 'testing' ? 'Testing…' : 'Queued…'}
        </span>
      ) : note ? (
        <span className="text-[11px] leading-4 text-muted">{note}</span>
      ) : null}
    </div>
  );
}
