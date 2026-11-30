import Link from 'next/link';
import { Sparkles } from 'lucide-react';
import { cn } from '@/components/ui/cn';
import {
  CTA_PRIMARY,
  PATHS,
  RSI_PROMISES,
  RSI_STEPS,
  SECTION_LEAD,
  SECTION_TITLE,
} from '@/components/landing/landing-content';
import { LandingReveal } from '@/components/landing/LandingReveal';
import { ThemedImage } from '@/components/landing/ThemedImage';
import type { Translate } from '@/i18n/types';

/**
 * `#rsi`: how the evolution happens.
 *
 * The loop is four steps - remember, distil into genes, reflect, carry it forward - and the
 * third one is accented, because reflection is what turns a stored note into a mechanism. The
 * numbering is real text, not a background image, so the order survives a screen reader and a
 * greyscale print.
 *
 * The four steps are a vertical rail (`border-l` + `pl-6`), not a 2x2 grid of boxes: a loop is
 * a sequence, and a sequence reads top to bottom. The rail also gives the eye one continuous
 * line to follow, which is the cheapest possible picture of "these four are one process". The
 * steps arrive one after another, 60ms apart, the first time the rail scrolls into view.
 *
 * The illustration sticks while the rail is being read (`lg:sticky`), so the drawing that
 * explains the four steps never leaves the viewport on a desktop. `lg:self-start` is not
 * decoration: a grid item stretches to the full row height by default, and a sticky box with
 * no spare height inside it has nothing to scroll within - the property would simply do
 * nothing, which is the one failure mode a screenshot cannot show. The figure is deliberately
 * not wrapped in a reveal: one more box around it changes the box it is sticky inside.
 *
 * The four promises below the loop are the honest half of the pitch: the master switch is
 * byte-for-byte zero when off, an unconfigured model leaves no trace, learning stays off until
 * onboarding is confirmed, and the effect question is answered by a holdout comparison rather
 * than by adjectives. `landing.rsi.acronym` is the only place on the page that spells out what
 * the three letters mean.
 */
export function LandingRsi({ t }: { t: Translate }) {
  return (
    <section
      id="rsi"
      aria-labelledby="rsi-title"
      className="scroll-mt-28 border-t border-border xl:scroll-mt-24"
    >
      <div
        className="mx-auto grid w-full max-w-console gap-12 px-6 py-24
          lg:grid-cols-[minmax(0,520px)_minmax(0,1fr)] lg:px-8 lg:py-32"
      >
        <div>
          <LandingReveal>
            <h2 id="rsi-title" className={SECTION_TITLE}>
              {t('landing.rsi.title')}
            </h2>
            <p className="mt-2 text-xs text-muted">{t('landing.rsi.acronym')}</p>
            <p className={SECTION_LEAD}>{t('landing.rsi.lead')}</p>
          </LandingReveal>

          <ol className="mt-10 space-y-6">
            {RSI_STEPS.map((step, index) => {
              const Icon = step.icon;
              const isEngine = step.id === 'reflect';
              return (
                <li key={step.id}>
                  <LandingReveal delay={index * 60}>
                    <div className="border-l border-border pl-6">
                      {/* Decorative: the `<ol>` already announces "1 of 4", so the printed
                          number is for the eye only and must not be read a second time. */}
                      <div className="flex items-center gap-3">
                        <span aria-hidden="true" className="mono text-2xs text-muted">
                          {String(index + 1).padStart(2, '0')}
                        </span>
                        <Icon
                          size={18}
                          strokeWidth={1.75}
                          aria-hidden="true"
                          className={isEngine ? 'text-brand' : 'text-text'}
                        />
                      </div>
                      <h3 className="mt-2 text-base font-medium">{t(step.titleKey)}</h3>
                      <p className="mt-1 text-sm leading-[22px] text-muted">{t(step.bodyKey)}</p>
                    </div>
                  </LandingReveal>
                </li>
              );
            })}
          </ol>

          <LandingReveal>
            <h3 className="mt-10 text-base font-medium">{t('landing.rsi.trust.title')}</h3>
            <ul className="mt-3 space-y-2">
              {RSI_PROMISES.map((promise) => (
                <li key={promise.id} className="flex gap-2 text-sm leading-[22px] text-muted">
                  <Sparkles
                    size={14}
                    strokeWidth={1.75}
                    aria-hidden="true"
                    className="mt-1 shrink-0 text-brand"
                  />
                  <span>{t(promise.labelKey)}</span>
                </li>
              ))}
            </ul>
            <Link href={PATHS.rsi} className={cn(CTA_PRIMARY, 'mt-8')}>
              {t('landing.rsi.cta')}
            </Link>
          </LandingReveal>
        </div>

        <figure className="lg:sticky lg:top-24 lg:self-start lg:pt-10">
          <ThemedImage
            src="/landing/rsi-loop.png"
            width={1200}
            height={800}
            loading="lazy"
            alt={t('landing.rsi.imageAlt')}
            className="w-full rounded-card border border-border"
          />
          <figcaption className="mt-3 text-xs leading-[18px] text-muted">
            {t('landing.rsi.caption')}
          </figcaption>
        </figure>
      </div>
    </section>
  );
}
