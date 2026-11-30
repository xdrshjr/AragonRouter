import { LandingReveal } from '@/components/landing/LandingReveal';
import {
  FACTS,
  SECTION_LEAD,
  SECTION_TITLE,
} from '@/components/landing/landing-content';
import type { Translate } from '@/i18n/types';

/**
 * `#proof`: four numbers and one real screenshot.
 *
 * Every number comes from {@link FACTS} and every one of them can be counted in this
 * repository - two protocol entry points, six media capability ids, three account tiers,
 * one process. This section counts; it does not measure. The performance claims live in
 * `#benchmarks`, where they are tied to a provenance record and have to say whether they are
 * measured. Nothing here is a percentage, because a percentage is the kind of thing a reader
 * can never check by counting.
 *
 * The screenshot is the console this project runs (`public/screenshot-01.png`, its
 * provenance recorded in `README.md`), not a mock-up. It is framed by a browser window drawn
 * in CSS - three dots and an address - which is honest in a way that drawing a window *into*
 * the screenshot would not be: the picture is still the untouched capture, and the frame is
 * furniture around it. The address is the documentation host (`your-router.example`), so the
 * frame names nothing third-party and adds no `/api/` literal to this directory.
 *
 * The `<dl>` keeps each term (`dt`) before its description (`dd`): the content model
 * requires that order, and a screen reader reads in DOM order, so a `dd` first would
 * announce "2" before saying what it counts. The value still sits on top visually, via
 * `flex flex-col-reverse`.
 */
export function LandingProof({ t }: { t: Translate }) {
  return (
    <section id="proof" aria-labelledby="proof-title" className="border-t border-border">
      <div className="mx-auto w-full max-w-console px-6 py-24 lg:px-8 lg:py-32">
        <LandingReveal>
          <h2 id="proof-title" className={SECTION_TITLE}>
            {t('landing.proof.title')}
          </h2>
          <p className={SECTION_LEAD}>{t('landing.proof.lead')}</p>
        </LandingReveal>

        <LandingReveal delay={90}>
          <dl className="mt-10 grid grid-cols-2 gap-4 sm:grid-cols-4">
            {FACTS.map((fact) => (
              <div
                key={fact.id}
                className="flex flex-col-reverse rounded-card border border-border bg-surface p-6"
              >
                <dt className="mt-1 text-xs text-muted">{t(fact.labelKey)}</dt>
                <dd className="tabular text-3xl font-semibold tracking-tight">{fact.value}</dd>
              </div>
            ))}
          </dl>
        </LandingReveal>

        <LandingReveal delay={180}>
          <figure className="mx-auto mt-10 max-w-[960px]">
            <div
              className="overflow-hidden rounded-card border border-border bg-surface shadow-pop"
            >
              <div
                aria-hidden="true"
                className="flex items-center gap-2 border-b border-border px-3 py-2"
              >
                <span className="h-2 w-2 rounded-full bg-border-strong" />
                <span className="h-2 w-2 rounded-full bg-border-strong" />
                <span className="h-2 w-2 rounded-full bg-border-strong" />
                <span className="mono ml-2 truncate text-2xs text-muted">
                  your-router.example/console
                </span>
              </div>
              <img
                src="/screenshot-01.png"
                width={3055}
                height={1622}
                loading="lazy"
                decoding="async"
                alt={t('landing.proof.imageAlt')}
                className="block w-full"
              />
            </div>
            <figcaption className="mt-3 text-xs leading-[18px] text-muted">
              {t('landing.proof.caption')}
            </figcaption>
          </figure>
        </LandingReveal>
      </div>
    </section>
  );
}
