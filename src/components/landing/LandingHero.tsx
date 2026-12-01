import Link from 'next/link';
import { CTA_PRIMARY, CTA_SECONDARY, HERO_HUD, PATHS } from '@/components/landing/landing-content';
import type { Translate } from '@/i18n/types';

/**
 * The hero: one `h1`, the product's own tagline, one lead, two CTAs and the stage.
 *
 * The headline states the one thing the page exists to say - a model becomes an all-rounder -
 * and the second line reuses `shell.product.tagline` instead of a new sentence. That tagline is
 * already the console's own one-liner; writing a second one here is how a marketing page starts
 * disagreeing with the product it advertises.
 *
 * The stage is a dark, bordered window holding the rendered warrior. It is the same picture in
 * both themes, the way a dark product photograph sits on a light page: a 3D render cannot be
 * re-projected onto a light plate (its background and its darkest shadows are the same colour),
 * and the border is what turns it from "a black rectangle floating in the layout" into an
 * exhibit. The soft radial behind it breathes - the ambient motion on the page - and the HUD in
 * its corner is a piece of product UI: what the response header of a boosted request carries,
 * which is a protocol string and not a performance claim.
 *
 * The figure carries an argument the old abstract plate could not: one machine, armoured, six lit
 * plate seams, a hexagonal shield. Six plates over six capability edges is the same claim the radar
 * in `#hexagon` makes, so the picture and the chart say one thing instead of two. The caption
 * under it is where the honesty lives - it says outright that this is an illustration and not a
 * screenshot, and it names what the two ends of the comparison are.
 *
 * The load sequence is CSS only: the headline and the stage fade (no displacement on the largest
 * element, so nothing layout-shifts), the rest rises in 60ms steps. Both decorative overlays are
 * `absolute inset-0` layers on `aria-hidden` elements, so they sit inside the frame without ever
 * touching a layout box - a `transform` on a layer repaints, it does not reflow. There is no chip
 * and no stat pill: while the benchmark numbers are not measured there is no number that belongs
 * above the fold, and once they are measured they belong in `#benchmarks` next to the badge that
 * says so.
 *
 * `.dot-grid` appears only here and in the closing band - a texture on every section would turn
 * the page into noise.
 */
export function LandingHero({ t }: { t: Translate }) {
  return (
    <section aria-labelledby="hero-title" className="dot-grid relative overflow-hidden">
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 top-0 h-64
          bg-[radial-gradient(60%_120%_at_50%_0%,var(--brand-soft),transparent_70%)]"
      />
      <div
        className="relative mx-auto grid w-full max-w-console gap-12 px-6 py-16
          lg:grid-cols-[minmax(0,1fr)_minmax(0,36rem)] lg:items-center lg:gap-10 lg:px-8 lg:py-24"
      >
        <div>
          <h1
            id="hero-title"
            className="animate-fade-in text-balance text-4xl font-semibold leading-[1.08]
              tracking-[-0.035em] sm:text-5xl lg:text-6xl"
          >
            <span className="block">{t('landing.hero.headline')}</span>
          </h1>
          <p
            className="animate-rise-in mt-4 max-w-[40ch] text-xl font-medium text-muted
              [animation-delay:60ms] lg:text-2xl"
          >
            {t('shell.product.tagline')}
          </p>
          <p
            className="animate-rise-in mt-6 max-w-[56ch] text-lg leading-7 text-muted
              [animation-delay:120ms]"
          >
            {t('landing.hero.lead')}
          </p>
          <div
            className="animate-rise-in mt-8 flex flex-col gap-3 sm:flex-row
              [animation-delay:180ms]"
          >
            <Link href={PATHS.rsi} className={CTA_PRIMARY}>
              {t('landing.hero.ctaPrimary')}
            </Link>
            <Link href={PATHS.console} className={CTA_SECONDARY}>
              {t('landing.hero.ctaSecondary')}
            </Link>
          </div>
          <p className="animate-rise-in mt-4 text-xs text-muted [animation-delay:240ms]">
            {t('landing.hero.note')}
          </p>
        </div>

        <figure className="animate-fade-in relative [animation-delay:120ms]">
          <div
            aria-hidden="true"
            className="animate-breathe pointer-events-none absolute -inset-10 rounded-full
              bg-[radial-gradient(50%_50%_at_50%_50%,var(--brand-soft),transparent_70%)]"
          />
          <div className="relative overflow-hidden rounded-card border border-border shadow-pop">
            {/* A single jade charge sweeping the armour, once, on load. Decorative: the figure
                reads without it, and the reduced-motion rule collapses it to nothing. */}
            <div
              aria-hidden="true"
              className="animate-seam-sweep pointer-events-none absolute inset-0"
            />
            <img
              src="/landing/hero-evolution.png"
              width={1536}
              height={960}
              loading="eager"
              fetchPriority="high"
              decoding="async"
              alt={t('landing.hero.imageAlt')}
              className="block w-full"
            />
            {/* A slow specular pass over the armour seams: two cycles, then it stops. Same rules
                as the sweep above - a layer, not a box. */}
            <div
              aria-hidden="true"
              className="animate-plate-glint pointer-events-none absolute inset-0"
            />
            {/* Product-UI motif, not copy and not a claim: the header a boosted response
                carries. */}
            <div
              aria-hidden="true"
              className="animate-rise-in absolute bottom-4 right-4 hidden w-56 rounded-card border
                border-border bg-surface p-4 shadow-pop [animation-delay:480ms] sm:block"
            >
              <p className="text-2xs text-muted">{t('landing.hero.hud.caption')}</p>
              <p className="mt-3 flex items-center justify-between gap-2">
                <span className="mono truncate text-xs text-text">{HERO_HUD.model}</span>
                <span
                  className="shrink-0 rounded-sm bg-brand px-1.5 py-0.5 text-2xs font-medium
                    text-on-brand"
                >
                  {t('landing.hero.title')}
                </span>
              </p>
              <p className="mono mt-1 truncate text-2xs text-muted">{HERO_HUD.applied}</p>
              <p className="mono mt-3 flex justify-between gap-2 text-2xs text-muted">
                <span>{HERO_HUD.status}</span>
                <span>{HERO_HUD.elapsed}</span>
              </p>
            </div>
          </div>
          <figcaption className="mt-4 flex flex-wrap items-center gap-x-5 gap-y-2 text-xs">
            {/* The disclosure comes first: it is the sentence this picture owes the reader. */}
            <span className="text-muted">{t('landing.hero.figure.caption')}</span>
            <span className="flex items-center gap-1.5 text-muted">
              <span aria-hidden="true" className="h-2 w-2 rounded-sm bg-muted" />
              {t('landing.benchmarks.legend.base')}
            </span>
            <span className="flex items-center gap-1.5 font-medium text-text">
              <span aria-hidden="true" className="h-2 w-2 rounded-sm bg-brand" />
              {t('landing.benchmarks.legend.ours')}
            </span>
            <span className="text-muted">{t('landing.hero.legend.armor')}</span>
          </figcaption>
        </figure>
      </div>
    </section>
  );
}
