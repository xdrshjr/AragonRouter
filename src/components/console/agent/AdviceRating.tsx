'use client';

import { ThumbsDown, ThumbsUp } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { ApiError, rateAgentAdvice } from '@/components/console/api';
import type {
  AdviceDelivery,
  AdviceVerdict,
  AgentRun,
} from '@/components/console/agent/agent-types';
import { Badge } from '@/components/ui/Badge';
import { cn } from '@/components/ui/cn';
import { useToast } from '@/components/ui/Toast';
import { useI18n } from '@/i18n/LocaleProvider';

const BUTTON =
  'inline-flex h-10 w-10 items-center justify-center rounded-md border border-border text-muted ' +
  'transition-colors hover:bg-surface-2 hover:text-text focus-visible:outline focus-visible:outline-2 ' +
  'focus-visible:outline-brand disabled:cursor-not-allowed disabled:opacity-60';
const PRESSED = 'border-brand/60 bg-brand/10 text-brand';

export interface AdviceRatingProps {
  run: AgentRun;
}

/** The delivery state a refused rating (`409`) names, if it names one. */
export function refusedDelivery(error: unknown): AdviceDelivery | null {
  if (!(error instanceof ApiError) || error.status !== 409) return null;
  const reason = error.details?.reason;
  if (reason === 'awaiting_delivery') return 'waiting';
  return reason === 'not_delivered' ? 'undelivered' : null;
}

/** What replaces the thumbs while the model has not (yet) seen the advice. */
export function DeliveryNote({ delivery }: { delivery: 'waiting' | 'undelivered' }): ReactNode {
  const { t } = useI18n();
  const waiting = delivery === 'waiting';
  return (
    <span
      className="flex flex-wrap items-center gap-1.5"
      data-advice-delivery={delivery}
      title={t(waiting ? 'agent.activity.deliveryWaitingHint' : 'agent.activity.deliveryNoneHint')}
    >
      <Badge tone="neutral" dot>
        {t(waiting ? 'agent.activity.deliveryWaiting' : 'agent.activity.deliveryNone')}
      </Badge>
    </span>
  );
}

/**
 * Two toggle buttons that rate one piece of reflection advice. A click shows its effect at
 * once and is undone if the server refuses; pressing the active button again withdraws it.
 */
export function AdviceRating({ run }: AdviceRatingProps): ReactNode {
  const { t } = useI18n();
  const toast = useToast();
  const [rating, setRating] = useState<AdviceVerdict | null>(run.feedback);
  const [isBusy, setIsBusy] = useState(false);
  const [delivery, setDelivery] = useState<AdviceDelivery | null>(run.delivery);

  async function choose(verdict: AdviceVerdict): Promise<void> {
    const previous = rating;
    const next = previous === verdict ? null : verdict;
    setRating(next);
    setIsBusy(true);
    try {
      await rateAgentAdvice(run.id, next);
    } catch (error) {
      setRating(previous);
      const refused = refusedDelivery(error);
      if (refused) setDelivery(refused);
      toast.push({
        title: t(refused ? 'agent.activity.rateNotDelivered' : 'agent.activity.rateFailed'),
        tone: 'danger',
      });
    } finally {
      setIsBusy(false);
    }
  }

  if (delivery === 'waiting' || delivery === 'undelivered') return <DeliveryNote delivery={delivery} />;
  return (
    <div role="group" aria-label={t('agent.activity.rateGroup')} className="flex items-center gap-1.5">
      <button
        type="button"
        aria-pressed={rating === 'helpful'}
        aria-label={t('agent.activity.rateHelpful')}
        title={t('agent.activity.rateHelpful')}
        disabled={isBusy}
        onClick={() => void choose('helpful')}
        className={cn(BUTTON, rating === 'helpful' && PRESSED)}
      >
        <ThumbsUp size={15} aria-hidden="true" />
      </button>
      <button
        type="button"
        aria-pressed={rating === 'noise'}
        aria-label={t('agent.activity.rateNoise')}
        title={t('agent.activity.rateNoise')}
        disabled={isBusy}
        onClick={() => void choose('noise')}
        className={cn(BUTTON, rating === 'noise' && PRESSED)}
      >
        <ThumbsDown size={15} aria-hidden="true" />
      </button>
    </div>
  );
}
