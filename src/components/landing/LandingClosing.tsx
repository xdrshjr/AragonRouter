import Link from 'next/link';
import { CTA_PRIMARY, CTA_SECONDARY, PATHS } from '@/components/landing/landing-content';
import { LandingReveal } from '@/components/landing/LandingReveal';
import type { Translate } from '@/i18n/types';

/**
 * The closing band: one photograph under two scrims, then the last call to action.
 *
 * The photograph is atmosphere, not evidence, and its `alt` says so ("abstract layered
 * light") instead of pretending to describe a screen. What matters is contrast: the copy
 * sits on the brightest part of a near-white beam photograph, so the veil has to be strong.
 * Two layers do the work, both painted from the `--bg` token rather than from a literal
 * `#121212`, so the light theme gets the same treatment in white:
 *
 *  1. an `opacity-70` veil over the whole band - strong enough to keep the copy above 4.5:1
 *     on the photograph's brightest highlight (its max is 241/255; composited over `#121212`
 *     that becomes ~80/255, where `--text` still reads at ~6.5:1), light enough that the beam
 *     is still visible as atmosphere. Measured in
 *     `docs/plans/rsi-evolution-landing/verify/walkthrough.md`;
 *  2. a vertical `linear-gradient` that fades the band into `var(--bg)` at its top and
 *     bottom edges, so the picture does not end on a visible rectangle.
 *
 * The lead is `--text`, not `--text-muted`: on a lit band muted falls to ~2.4:1, which is the
 * one place this page cannot afford it.
 *
 * Two class-name traps this file has already fallen into, both recorded in `verify/`:
 *  - `bg-bg/70` must be `bg-bg opacity-70`. The C10 colours are declared as `var(--bg)`, and
 *    Tailwind 3 emits an opacity modifier as `rgb(var(--bg) / .7)`, which is not a valid
 *    colour, so the veil painted **nothing** and the photograph rendered uncovered;
 *  - `opacity-72` must be a value on Tailwind's default opacity scale (70 / 75 / 80 ...). An
 *    off-scale name emits no rule at all, so the veil became fully opaque and hid the
 *    photograph completely. `tests/unit/landing/structure.test.ts` now rejects both shapes.
 *
 * The reveal wraps the copy only. The image and the two scrims are siblings outside it, so a
 * visitor without JavaScript sees the band exactly as rendered and nothing here depends on a
 * `transform` being applied to a full-bleed element.
 */
export function LandingClosing({ t }: { t: Translate }) {
  return (
    <section
      aria-labelledby="closing-title"
      className="relative overflow-hidden border-t border-border"
    >
      <img
        src="/landing/closing-band.jpg"
        width={2400}
        height={900}
        loading="lazy"
        decoding="async"
        alt={t('landing.closing.imageAlt')}
        className="absolute inset-0 h-full w-full object-cover"
      />
      <div aria-hidden="true" className="absolute inset-0 bg-bg opacity-70" />
      <div
        aria-hidden="true"
        className="absolute inset-0
          bg-[linear-gradient(180deg,var(--bg)_0%,transparent_22%,transparent_78%,var(--bg)_100%)]"
      />
      <div
        className="relative mx-auto w-full max-w-console px-6 py-24 text-center lg:px-8 lg:py-32"
      >
        <LandingReveal>
          <h2
            id="closing-title"
            className="text-balance text-2xl font-semibold tracking-tight lg:text-3xl"
          >
            {t('landing.closing.title')}
          </h2>
          <p className="mx-auto mt-4 max-w-[52ch] text-balance text-base leading-[26px] text-text">
            {t('landing.closing.lead')}
          </p>
          <div className="mt-8 flex flex-col justify-center gap-3 sm:flex-row">
            <Link href={PATHS.console} className={CTA_PRIMARY}>
              {t('landing.closing.cta')}
            </Link>
            <Link href={PATHS.docs} className={CTA_SECONDARY}>
              {t('landing.closing.secondary')}
            </Link>
          </div>
        </LandingReveal>
      </div>
    </section>
  );
}
