'use client';

import { useState, type ReactNode } from 'react';
import { Check, Flag, HelpCircle, ThumbsDown } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { isAbortError, SKILL_FEEDBACK_VERDICTS, type SkillFeedbackOutcome, type SkillFeedbackVerdict } from '@/components/console/api';
import { describeSkillFailure } from '@/components/console/skills/skills-copy';
import { useI18n } from '@/i18n/LocaleProvider';

/** One button per verdict, with the icon that makes the four distinguishable at a glance. */
const ICONS: Readonly<Record<SkillFeedbackVerdict, ReactNode>> = {
  helped: <Check size={12} aria-hidden="true" />,
  misleading: <ThumbsDown size={12} aria-hidden="true" />,
  not_applicable: <HelpCircle size={12} aria-hidden="true" />,
  outdated: <Flag size={12} aria-hidden="true" />,
};

const LABEL_KEYS = {
  helped: 'skill.feedback.helped',
  misleading: 'skill.feedback.misleading',
  not_applicable: 'skill.feedback.notApplicable',
  outdated: 'skill.feedback.outdated',
} as const;

export interface SkillFeedbackButtonsProps {
  skillName: string;
  /** Which verdict this session already sent, so the choice is visible (there is one per day). */
  onVerdict: (verdict: SkillFeedbackVerdict) => Promise<SkillFeedbackOutcome>;
  /** The write landed: the drawer refetches, and the caller may show the flag banner. */
  onRecorded?: (outcome: SkillFeedbackOutcome, verdict: SkillFeedbackVerdict) => void;
  disabled?: boolean;
}

/**
 * The four verdicts of a skill (spec E §4.2, §8.3).
 *
 * One request per click, and the answer is counts only - so the component never has to merge a
 * whole skill back into the drawer. A failure lands inside the panel as a sentence; the drawer
 * owns the alert strip (R2's error-channel rule), so this component reports upward and renders
 * nothing on its own.
 */
export function SkillFeedbackButtons({
  skillName,
  onVerdict,
  onRecorded,
  disabled = false,
}: SkillFeedbackButtonsProps): ReactNode {
  const { t } = useI18n();
  const [busy, setBusy] = useState<SkillFeedbackVerdict | null>(null);
  const [chosen, setChosen] = useState<SkillFeedbackVerdict | null>(null);
  const [problem, setProblem] = useState<string | null>(null);

  async function send(verdict: SkillFeedbackVerdict): Promise<void> {
    setBusy(verdict);
    setProblem(null);
    try {
      const outcome = await onVerdict(verdict);
      setChosen(verdict);
      onRecorded?.(outcome, verdict);
    } catch (error) {
      if (!isAbortError(error)) setProblem(describeSkillFailure(t, error));
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="space-y-1.5">
      <p className="text-xs font-medium text-text">{t('skill.feedback.title')}</p>
      <p className="text-[11px] leading-4 text-muted">{t('skill.feedback.hint')}</p>
      <div
        role="group"
        aria-label={t('skill.feedback.aria', { name: skillName })}
        className="flex flex-wrap gap-1.5"
      >
        {SKILL_FEEDBACK_VERDICTS.map((verdict) => (
          <Button
            key={verdict}
            size="sm"
            variant={chosen === verdict ? 'primary' : 'secondary'}
            loading={busy === verdict}
            disabled={disabled || (busy !== null && busy !== verdict)}
            aria-pressed={chosen === verdict}
            onClick={() => {
              void send(verdict);
            }}
          >
            {ICONS[verdict]}
            {t(LABEL_KEYS[verdict])}
          </Button>
        ))}
      </div>
      {chosen !== null ? (
        <p role="status" className="text-[11px] leading-4 text-muted">
          {t('skill.feedback.saved')}
        </p>
      ) : null}
      {problem !== null ? (
        <p role="alert" className="text-[11px] leading-4 text-danger">
          {problem}
        </p>
      ) : null}
    </div>
  );
}
