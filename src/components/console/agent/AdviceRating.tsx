'use client';

import { ThumbsDown, ThumbsUp } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { rateAgentAdvice } from '@/components/console/api';
import type { AdviceVerdict, AgentRun } from '@/components/console/agent/agent-types';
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

/**
 * Two toggle buttons that rate one piece of reflection advice. A click shows its effect at
 * once and is undone if the server refuses; pressing the active button again withdraws it.
 */
export function AdviceRating({ run }: AdviceRatingProps): ReactNode {
  const { t } = useI18n();
  const toast = useToast();
  const [rating, setRating] = useState<AdviceVerdict | null>(run.feedback);
  const [isBusy, setIsBusy] = useState(false);

  async function choose(verdict: AdviceVerdict): Promise<void> {
    const previous = rating;
    const next = previous === verdict ? null : verdict;
    setRating(next);
    setIsBusy(true);
    try {
      await rateAgentAdvice(run.id, next);
    } catch {
      setRating(previous);
      toast.push({ title: t('agent.activity.rateFailed'), tone: 'danger' });
    } finally {
      setIsBusy(false);
    }
  }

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
