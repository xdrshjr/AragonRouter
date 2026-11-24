import Link from 'next/link';
import { Sparkles } from 'lucide-react';
import { CTA_PRIMARY, CTA_SECONDARY, PATHS } from '@/components/landing/landing-content';
import { ThemedImage } from '@/components/landing/ThemedImage';
import type { Translate } from '@/i18n/types';

/**
 * The hero: one `h1`, one lead, two CTAs and the main illustration.
 *
 * The second line of the `h1` reuses `shell.product.tagline` instead of a new sentence.
 * That tagline is already the console's own one-liner; writing a second one here is how
 * a marketing page starts disagreeing with the product it advertises.
 *
 * The illustration sits in a `figure` with a soft brand glow behind it and the card's own
 * border and shadow in front. The art is a composed object - a graphite plate seen from
 * three-quarters - so the frame is what turns it into an exhibit instead of a rectangle of
 * drawing floating on the page. The previous version instead faded the drawing's bottom edge
 * into the page with a gradient, which was the right trick for line work that simply stopped
 * and the wrong one for a solid object: it would have cut the plate's own silhouette.
 *
 * The glow is the same radial the sign-in card uses (`src/app/login/page.tsx`), and
 * `.dot-grid` appears only here and in the closing band - a texture on every section
 * would turn the page into noise.
 */
export function LandingHero({ t }: { t: Translate }) {
  return (
    <section
      aria-labelledby="hero-title"
      className="dot-grid relative overflow-hidden border-t border-border"
    >
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 top-0 h-64 bg-[radial-gradient(60%_120%_at_50%_0%,var(--brand-soft),transparent_70%)]"
      />
      <div className="relative mx-auto grid w-full max-w-console gap-12 px-6 py-20 lg:grid-cols-[minmax(0,1.05fr)_minmax(0,560px)] lg:items-center lg:px-8 lg:py-28">
        <div className="animate-fade-in">
          <span className="inline-flex items-center gap-2 rounded-full border border-border bg-surface px-3 py-1 text-xs text-muted">
            <Sparkles size={14} strokeWidth={1.75} className="text-brand" aria-hidden="true" />
            {t('landing.hero.chip')}
          </span>
          <h1
            id="hero-title"
            className="mt-6 text-balance text-4xl font-semibold leading-[1.1] tracking-[-0.035em] sm:text-5xl lg:text-6xl"
          >
            <span className="block">{t('landing.hero.title')}</span>
            <span className="mt-3 block text-xl font-medium text-muted lg:text-2xl">
              {t('shell.product.tagline')}
            </span>
          </h1>
          <p className="mt-6 max-w-[52ch] text-balance text-base leading-[26px] text-muted">
            {t('landing.hero.lead')}
          </p>
          <div className="mt-8 flex flex-col gap-3 sm:flex-row">
            <Link href={PATHS.rsi} className={CTA_PRIMARY}>
              {t('landing.hero.ctaPrimary')}
            </Link>
            <Link href={PATHS.console} className={CTA_SECONDARY}>
              {t('landing.hero.ctaSecondary')}
            </Link>
          </div>
          <p className="mt-4 text-xs text-muted">{t('landing.hero.note')}</p>
        </div>

        <figure className="relative">
          <div
            aria-hidden="true"
            className="absolute -inset-6 rounded-xl bg-[radial-gradient(50%_50%_at_50%_50%,var(--brand-soft),transparent_70%)]"
          />
          <ThemedImage
            src="/landing/hero-rsi.png"
            highDensitySrc="/landing/hero-rsi@2x.png"
            sizes="(min-width: 1024px) 560px, 100vw"
            width={1600}
            height={1000}
            loading="eager"
            fetchPriority="high"
            alt={t('landing.hero.imageAlt')}
            className="relative w-full rounded-card border border-border shadow-pop"
          />
        </figure>
      </div>
    </section>
  );
}
