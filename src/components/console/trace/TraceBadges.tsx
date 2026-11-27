'use client';

import type { ReactNode } from 'react';
import { Badge, type BadgeTone } from '@/components/ui/Badge';
import { cn } from '@/components/ui/cn';
import { useI18n } from '@/i18n/LocaleProvider';
import type { MessageKey } from '@/i18n/messages';
import type { TraceCaptureState, TraceOutcome, TraceStage } from '@/components/console/api';

/**
 * C-TRACE: the small labels the drawer repeats everywhere - capture state, span outcome,
 * phase name, and the `r1g2m3` augmentation chips.
 *
 * All of them resolve their text through the `trace` namespace, so nothing here is a literal
 * (spec §8.3: copy is never inlined in a component). Status is never carried by colour alone: every badge
 * also prints a word, which is what keeps the timeline readable in a monochrome screenshot.
 */

/** Tone per capture state: the only place a colour is chosen. */
const STATE_TONES: Record<TraceCaptureState, BadgeTone> = {
  open: 'info',
  closed: 'success',
  partial: 'warning',
  aborted: 'warning',
  failed: 'danger',
};

const STATE_KEYS: Record<TraceCaptureState, MessageKey> = {
  open: 'trace.state.open',
  closed: 'trace.state.closed',
  partial: 'trace.state.partial',
  aborted: 'trace.state.aborted',
  failed: 'trace.state.failed',
};

const OUTCOME_TONES: Record<TraceOutcome, BadgeTone> = {
  ok: 'success',
  skipped: 'neutral',
  failed: 'danger',
  truncated: 'warning',
  aborted: 'warning',
  denied: 'danger',
};

const OUTCOME_KEYS: Record<TraceOutcome, MessageKey> = {
  ok: 'trace.outcome.ok',
  skipped: 'trace.outcome.skipped',
  failed: 'trace.outcome.failed',
  truncated: 'trace.outcome.truncated',
  aborted: 'trace.outcome.aborted',
  denied: 'trace.outcome.denied',
};

const STAGE_KEYS: Record<TraceStage, MessageKey> = {
  ingress: 'trace.stage.ingress',
  guard: 'trace.stage.guard',
  agent_plan: 'trace.stage.agentPlan',
  agent_fast: 'trace.stage.agentFast',
  agent_review: 'trace.stage.agentReview',
  agent_inject: 'trace.stage.agentInject',
  route: 'trace.stage.route',
  upstream: 'trace.stage.upstream',
  tap: 'trace.stage.tap',
  response: 'trace.stage.response',
  persist: 'trace.stage.persist',
};

/** The capture lifecycle of one request. */
export function CaptureStateBadge({ state }: { state: TraceCaptureState }): ReactNode {
  const { t } = useI18n();
  return (
    <Badge tone={STATE_TONES[state]} dot>
      {t(STATE_KEYS[state])}
    </Badge>
  );
}

/** How one span ended. */
export function OutcomeBadge({ outcome }: { outcome: TraceOutcome }): ReactNode {
  const { t } = useI18n();
  return <Badge tone={OUTCOME_TONES[outcome]}>{t(OUTCOME_KEYS[outcome])}</Badge>;
}

/** The phase name, translated. Falls back to the raw stage for a stage this build predates. */
export function stageLabel(t: (key: MessageKey) => string, stage: TraceStage): string {
  const key = STAGE_KEYS[stage];
  return key ? t(key) : stage;
}

/** Parse `r1g2m3` into the three counts the chips print. */
export function parseApplied(code: string | null | undefined): {
  reflection: number;
  gene: number;
  memory: number;
} {
  const counts = { reflection: 0, gene: 0, memory: 0 };
  if (!code) return counts;
  for (const match of code.matchAll(/([rgm])(\d+)/g)) {
    const [, letter, digits] = match;
    if (!letter || !digits) continue;
    const value = Number.parseInt(digits, 10);
    if (!Number.isFinite(value)) continue;
    if (letter === 'r') counts.reflection = value;
    if (letter === 'g') counts.gene = value;
    if (letter === 'm') counts.memory = value;
  }
  return counts;
}

/**
 * The `r1g2m3` augmentation chips, e.g. `review 1 · gene 2 · memory 3` (spec §8.1).
 *
 * Orange is reserved for the RSI line on purpose, so these are the one place besides the
 * injection panel that uses the brand tone. A code that parses to nothing renders nothing,
 * instead of three zeros pretending to be information.
 */
export function AgentAppliedChips({
  code,
  className,
}: {
  code: string | null | undefined;
  className?: string;
}): ReactNode {
  const { t } = useI18n();
  const counts = parseApplied(code);
  if (counts.reflection + counts.gene + counts.memory === 0) return null;
  return (
    <span className={cn('inline-flex flex-wrap items-center gap-1', className)}>
      {counts.reflection > 0 ? (
        <Badge tone="brand" mono>
          {t('trace.rsi.unitsReview')} {counts.reflection}
        </Badge>
      ) : null}
      {counts.gene > 0 ? (
        <Badge tone="brand" mono>
          {t('trace.rsi.kind.gene')} {counts.gene}
        </Badge>
      ) : null}
      {counts.memory > 0 ? (
        <Badge tone="brand" mono>
          {t('trace.rsi.kind.memory')} {counts.memory}
        </Badge>
      ) : null}
    </span>
  );
}

/** A compact `captureMode` marker: the meta/full distinction matters when reading evidence. */
export function CaptureModeBadge({ mode }: { mode: 'meta' | 'full' }): ReactNode {
  const { t } = useI18n();
  return (
    <Badge tone={mode === 'full' ? 'neutral' : 'info'}>
      {mode === 'full' ? t('trace.mode.full') : t('trace.mode.meta')}
    </Badge>
  );
}
