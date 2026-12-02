import Link from 'next/link';
import { CTA_PRIMARY, CTA_SECONDARY, PATHS } from '@/components/landing/landing-content';
import { LandingReveal } from '@/components/landing/LandingReveal';
import type { Translate } from '@/i18n/types';

/**
 * The closing band: one alpha ribbon under a `--bg` veil, then the last call to action.
 *
 * The picture is atmosphere, not evidence, and its `alt` says so ("a ribbon of light") instead
 * of pretending to describe a screen. It is an alpha plate - a soft band on a transparent field
 * - so it meets the page through its own alpha rather than through a dark stage, and the same
 * file serves both themes: `opacity-50` of `--bg` over a jade-tinged grey band reads on
 * `#121212` and on `#ffffff` alike, which is why there is no `-on-light` twin here.
 *
 * Two layers do the work, and only two:
 *
 *  1. `mask-image` fades the band out above 26% and below 62%, so the copy sits on real `--bg`
 *     and the picture never ends on a visible rectangle;
 *  2. an `opacity-50` veil painted from the `--bg` token (never a `#121212` literal, so the
 *     light theme gets the same treatment in white) keeps the copy above 4.5:1 while leaving
 *     the band visible. The old `opacity-70` was sized for a photograph whose highlights reach
 *     241/255; over a low-contrast ribbon it only produced grey fog.
 *
 * The lead is `--text`, not `--text-muted`: over a lit band muted falls to ~2.4:1, which is the
 * one place this page cannot afford it.
 *
 * Two class-name traps this file has already fallen into, both recorded in `verify/`:
 *  - `bg-bg/70` must be `bg-bg opacity-50`. The C10 colours are declared as `var(--bg)`, and
 *    Tailwind 3 emits an opacity modifier as `rgb(var(--bg) / .7)`, which is not a valid
 *    colour, so the veil painted **nothing** and the band rendered uncovered;
 *  - `opacity-52` must be a value on Tailwind's default opacity scale (50 / 55 / 60 ...). An
 *    off-scale name emits no rule at all, so the veil became fully opaque and hid the picture.
 *    `tests/unit/landing/structure.test.ts` now rejects both shapes.
 *
 * The reveal wraps the copy only. The image and the veil are siblings outside it, so a visitor
 * without JavaScript sees the band exactly as rendered and nothing here depends on a
 * `transform` being applied to a full-bleed element.
 */
export function LandingClosing({ t }: { t: Translate }) {
  return (
    <section
      aria-labelledby="closing-title"
      className="relative overflow-hidden border-t border-border"
    >
      <img
        src="/landing/closing-band.png"
        width={2048}
        height={768}
        loading="lazy"
        decoding="async"
        alt={t('landing.closing.imageAlt')}
        className="absolute inset-0 h-full w-full object-cover
          [mask-image:linear-gradient(180deg,transparent_0%,black_26%,black_62%,transparent_100%)]"
      />
      <div aria-hidden="true" className="absolute inset-0 bg-bg opacity-50" />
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
