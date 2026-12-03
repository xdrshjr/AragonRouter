import { LandingReveal } from '@/components/landing/LandingReveal';
import { SECTION_TITLE } from '@/components/landing/landing-content';
import type { Translate } from '@/i18n/types';

export function LandingProof({ t }: { t: Translate }) {
  return (
    <section id="proof" aria-labelledby="proof-title" className="border-t border-border">
      <div className="mx-auto w-full max-w-console px-6 py-24 lg:px-8 lg:py-32">
        <LandingReveal>
          <p className="mb-3 text-sm font-medium text-muted">{t('landing.proof.label')}</p>
          <h2 id="proof-title" className={SECTION_TITLE}>{t('landing.proof.title')}</h2>
        </LandingReveal>
        <LandingReveal delay={90}>
          <ol className="mt-10 grid items-center gap-8 lg:grid-cols-3">
            <li>
              <h3 className="text-lg font-semibold text-text">{t('landing.proof.before.title')}</h3>
              <p className="mt-3 leading-7 text-muted">{t('landing.proof.before.body')}</p>
            </li>
            <li className="rounded-card border border-border bg-surface p-6">
              <h3 className="text-lg font-semibold text-text">{t('landing.proof.skill.title')}</h3>
              <p className="mt-3 leading-7 text-muted">{t('landing.proof.skill.proposal')}</p>
              <p className="my-4 border-l-2 border-brand pl-4 text-xl font-semibold leading-snug text-text">
                {t('landing.proof.skill.rule')}
              </p>
              <p className="text-sm text-muted">{t('landing.proof.skill.accepted')}</p>
            </li>
            <li>
              <h3 className="text-lg font-semibold text-text">{t('landing.proof.after.title')}</h3>
              <p className="mt-3 leading-7 text-muted">{t('landing.proof.after.body')}</p>
            </li>
          </ol>
        </LandingReveal>
      </div>
    </section>
  );
}
