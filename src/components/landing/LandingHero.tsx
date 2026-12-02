import Link from 'next/link';
import { CTA_PRIMARY, CTA_SECONDARY, HERO_HUD, PATHS } from '@/components/landing/landing-content';
import { ThemedImage } from '@/components/landing/ThemedImage';
import type { Translate } from '@/i18n/types';

/**
 * The hero: one `h1`, the product's own tagline, one lead, two CTAs and the figure.
 *
 * The headline states the one thing the page exists to say - a model becomes an all-rounder -
 * and the second line reuses `shell.product.tagline` instead of a new sentence. That tagline is
 * already the console's own one-liner; writing a second one here is how a marketing page starts
 * disagreeing with the product it advertises.
 *
 * The figure is an **alpha plate**: its field is transparent, so it sits on `--bg` in either
 * theme with no border, no shadow and no dark stage. That stage existed to explain a black
 * rectangle; removing the rectangle from the pixels removes the need for it. The HUD in the
 * corner is a piece of product UI - what the response header of a boosted request carries,
 * which is a protocol string and not a performance claim.
 *
 * Behind the headline sit two ambient layers, `aura-breathe` (10s) and `aura-drift` (18s). They
 * are `aria-hidden`, `pointer-events-none`, `absolute inset-0` layers that paint `--brand-soft`
 * and animate opacity and transform only, so they cost the compositor nothing and never touch a
 * layout box. Two layers rather than one: a single breathing light at any period above ~6s reads
 * as the page flickering, while a 10s and an 18s layer drift in and out of phase over a 90s
 * envelope and read as breathing. The 10/18 pair is coprime on purpose.
 *
 * Three details on those layers are load-bearing and must not be "simplified" away:
 *  - the left column needs `relative`, or the layers resolve against the whole hero grid and
 *    the light washes over the illustration instead of sitting behind the headline;
 *  - they need `isolate` on that column plus `-z-10` on themselves: a positioned box paints
 *    above in-flow text, so without `-z-10` the light covers the headline, and without
 *    `isolate` a negative z-index drops behind the page background and disappears entirely;
 *  - `globals.css` paints them with `--brand-soft` and **no** `mix-blend-mode`: `screen` is
 *    what the plate-seam overlays use, and on a white `--bg` it resolves to white, i.e. a
 *    breathing layer that is invisible in exactly one of the two themes.
 *
 * The load sequence is CSS only: the headline and the figure fade (no displacement on the
 * largest element, so nothing layout-shifts), the rest rises in 60ms steps. There is no chip
 * and no stat pill: while the benchmark numbers are not measured there is no number that
 * belongs above the fold.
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
        {/* The ambient layers' positioning host and stacking context. Both are required; see
            the note above - `relative` alone puts the light over the copy, `isolate` alone
            leaves nothing to position against. */}
        <div className="relative isolate">
          <h1
            id="hero-title"
            className="animate-fade-in text-balance text-4xl font-semibold leading-[1.08]
              tracking-[-0.035em] sm:text-5xl lg:text-6xl"
          >
            <span className="block">{t('landing.hero.headline')}</span>
          </h1>

          {/* Layer one: the primary breath. */}
          <div
            aria-hidden="true"
            className="hero-aura animate-aura-breathe pointer-events-none absolute inset-0 -z-10"
          />
          {/* Layer two: the drift, 8s out of phase with the one above. */}
          <div
            aria-hidden="true"
            className="hero-aura-drift animate-aura-drift pointer-events-none absolute inset-0 -z-10"
          />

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
          {/* The plate's own box: no border, no shadow, no background. It exists so the two
              decorative sweeps below track the picture rather than the figure's margin. */}
          <div className="relative">
            {/* A single jade charge sweeping the armour, once, on load. Decorative: the figure
                reads without it, and the reduced-motion rule collapses it to nothing. */}
            <div
              aria-hidden="true"
              className="animate-seam-sweep pointer-events-none absolute inset-0"
            />
            <ThemedImage
              src="/landing/hero-evolution.png"
              width={1440}
              height={900}
              loading="eager"
              fetchPriority="high"
              alt={t('landing.hero.imageAlt')}
              className="w-full"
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
                border-border bg-surface p-4 [animation-delay:480ms] sm:block"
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
