'use client';

import type { ReactNode } from 'react';
import { Check } from 'lucide-react';
import { cn } from '@/components/ui/cn';
import type {
  Checklist,
  ChecklistStepId,
} from '@/components/console/capabilities/capability-state';
import { CHECKLIST_STEP_KEYS } from '@/components/console/capabilities/capability-copy';
import { useI18n } from '@/i18n/LocaleProvider';

export interface SetupChecklistProps {
  checklist: Checklist;
  capabilityName: string;
  /** Jump to the drawer or dialog that completes the step. */
  onStep: (step: ChecklistStepId) => void;
}

const DONE_CLASS = 'border-brand/40 bg-[color:var(--brand-soft)] text-brand';
const TODO_CLASS = 'border-border-strong bg-surface-2 text-muted hover:text-text';

/**
 * The three-step setup checklist of one capability: switch, upstream, key tested (spec 3.3).
 * Each step is a button that opens the place where the step is done, grey while open and
 * green once done; the state is carried by the glyph and a spoken word as well as the colour.
 */
export function SetupChecklist({
  checklist,
  capabilityName,
  onStep,
}: SetupChecklistProps): ReactNode {
  const { t } = useI18n();
  return (
    <div>
      <ol
        aria-label={t('capability.checklist.aria', { name: capabilityName })}
        className="flex flex-wrap items-center gap-1"
      >
        {checklist.steps.map((step, index) => (
          <li key={step.id}>
            <button
              type="button"
              onClick={() => {
                onStep(step.id);
              }}
              className={cn(
                'inline-flex h-6 items-center gap-1 rounded border px-1.5 text-[11px] font-medium',
                'transition-colors duration-150 ease-console',
                'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2',
                'focus-visible:outline-brand',
                step.isDone ? DONE_CLASS : TODO_CLASS,
              )}
            >
              {step.isDone ? (
                <Check size={11} aria-hidden="true" />
              ) : (
                <span aria-hidden="true" className="tabular">
                  {index + 1}
                </span>
              )}
              {t(CHECKLIST_STEP_KEYS[step.id])}
              <span className="sr-only">
                {step.isDone ? t('capability.checklist.done') : t('capability.checklist.todo')}
              </span>
            </button>
          </li>
        ))}
      </ol>
      <p className="sr-only">
        {t('capability.checklist.progress', {
          done: checklist.doneCount,
          total: checklist.totalCount,
        })}
      </p>
    </div>
  );
}
