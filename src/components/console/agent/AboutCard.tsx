'use client';

import type { ReactNode } from 'react';
import { useI18n } from '@/i18n/LocaleProvider';

const FAQ = [
  ['agent.about.what.q', 'agent.about.what.a'],
  ['agent.about.wait.q', 'agent.about.wait.a'],
  ['agent.about.privacy.q', 'agent.about.privacy.a'],
  ['agent.about.missing.q', 'agent.about.missing.a'],
  ['agent.about.org.q', 'agent.about.org.a'],
  ['agent.capability.aboutQ', 'agent.capability.aboutA'],
  ['agent.about.control.q', 'agent.about.control.a'],
] as const;

/** A collapsible "how it works" card: plain answers to what members ask first. */
export function AboutCard(): ReactNode {
  const { t } = useI18n();
  return (
    <details className="group rounded-lg border border-border bg-surface px-4 py-3">
      <summary
        className={
          'cursor-pointer select-none text-sm font-semibold text-text outline-none ' +
          'focus-visible:ring-2 focus-visible:ring-brand/40'
        }
      >
        {t('agent.about.title')}
      </summary>
      <dl className="mt-3 space-y-3">
        {FAQ.map(([question, answer]) => (
          <div key={question}>
            <dt className="text-xs font-semibold text-text">{t(question)}</dt>
            <dd className="mt-0.5 text-xs leading-5 text-muted">{t(answer)}</dd>
          </div>
        ))}
      </dl>
    </details>
  );
}
