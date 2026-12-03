import Link from 'next/link';
import { CTA_PRIMARY, CTA_SECONDARY, PATHS } from '@/components/landing/landing-content';
import { LandingReveal } from '@/components/landing/LandingReveal';
import type { Translate } from '@/i18n/types';

/** The right-aligned robot and cables share one transparent band across both themes. */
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
        className="absolute inset-0 h-full w-full object-cover object-right lg:object-center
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
            <Link href={PATHS.rsi} className={CTA_PRIMARY}>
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
