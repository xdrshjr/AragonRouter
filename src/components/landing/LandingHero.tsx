import Link from 'next/link';
import { CTA_PRIMARY, CTA_SECONDARY, HERO_HUD, PATHS } from '@/components/landing/landing-content';
import { ThemedImage } from '@/components/landing/ThemedImage';
import type { Translate } from '@/i18n/types';

export function LandingHero({ t }: { t: Translate }) {
  return (
    <section aria-labelledby="hero-title" className="hero-sky dot-grid relative isolate overflow-hidden">
      <div
        aria-hidden="true"
        className="hero-aura animate-aura-breathe pointer-events-none absolute inset-0 -z-10"
      />
      <div
        aria-hidden="true"
        className="hero-aura-drift animate-aura-drift pointer-events-none absolute inset-0 -z-10"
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
            {t('landing.hero.positioning')}
          </p>
          <ul
            className="animate-rise-in mt-6 max-w-[56ch] list-disc space-y-2 ps-5 text-base
              leading-6 text-muted marker:text-brand [animation-delay:120ms]"
          >
            <li>{t('landing.hero.workflow')}</li>
            <li>{t('landing.hero.tools')}</li>
            <li>{t('landing.hero.feedback')}</li>
            <li>{t('landing.hero.skills')}</li>
          </ul>
          <div
            className="animate-rise-in mt-8 flex flex-col gap-3 sm:flex-row
              [animation-delay:180ms]"
          >
            <Link href={PATHS.rsi} className={CTA_PRIMARY}>
              {t('landing.hero.ctaPrimary')}
            </Link>
            <a href="#hexagon" className={CTA_SECONDARY}>
              {t('landing.hero.ctaSecondary')}
            </a>
          </div>
          <p className="animate-rise-in mt-4 text-xs text-muted [animation-delay:240ms]">
            {t('landing.hero.note')}
          </p>
        </div>

        <figure className="animate-fade-in relative [animation-delay:120ms]">
          {/* The plate's own box: no border, no shadow, no background. It exists so the two
              decorative sweeps below track the picture rather than the figure's margin. */}
          <div className="relative">
            {/* A single jade charge sweeping the patch panel, once, on load. Decorative: the figure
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
            {/* A slow specular pass over the connectors: two cycles, then it stops. Same rules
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
