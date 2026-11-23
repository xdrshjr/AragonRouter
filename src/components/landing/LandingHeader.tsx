import Link from 'next/link';
import { BrandMark } from '@/components/brand/BrandMark';
import { ANCHORS, CTA_HEADER, PATHS } from '@/components/landing/landing-content';
import type { Translate } from '@/i18n/types';

/**
 * The landing page header: brand, three anchors, the two public pages, one CTA.
 *
 * No hamburger and no drawer below `md`. A three-item anchor list does not justify a
 * client component with its own focus trap, and the visitor's real first action on a
 * narrow screen is the call to action - which stays visible at every width.
 *
 * The CTA is a `Link` carrying {@link CTA_HEADER} (36 px, the console topbar's height),
 * not the `Button` primitive: `Button` renders a `<button>` and has no `href`.
 */
export function LandingHeader({ t }: { t: Translate }) {
  return (
    <header className="sticky top-0 z-40 border-b border-border">
      {/*
        The translucent tint is a separate layer: `bg-bg/80` would ask Tailwind to emit
        `rgb(var(--bg) / 0.8)`, which is not a valid colour, so the header would have had no
        background at all. `bg-bg` plus `opacity-80` is the form that works with a token.
      */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 bg-bg opacity-80 backdrop-blur"
      />
      <div className="relative mx-auto flex w-full max-w-console items-center gap-2 px-4 py-3 sm:gap-4 sm:px-6 lg:px-8">
        <Link href="/" className="flex min-w-0 items-center" aria-label="AragonRouter">
          <BrandMark size={28} withWordmark />
        </Link>

        <nav aria-label={t('landing.nav.label')} className="hidden md:flex md:items-center md:gap-6">
          {ANCHORS.map((anchor) => (
            <a
              key={anchor.id}
              href={`#${anchor.id}`}
              className="text-sm text-muted transition-colors duration-150 ease-console hover:text-text"
            >
              {t(anchor.labelKey)}
            </a>
          ))}
        </nav>

        <div className="ml-auto flex items-center gap-3">
          <Link
            href={PATHS.docs}
            className="hidden text-sm text-muted transition-colors duration-150 ease-console hover:text-text sm:inline"
          >
            {t('landing.footer.docs')}
          </Link>
          <Link
            href={PATHS.install}
            className="hidden text-sm text-muted transition-colors duration-150 ease-console hover:text-text lg:inline"
          >
            {t('landing.footer.install')}
          </Link>
          <Link href={PATHS.rsi} className={CTA_HEADER}>
            {t('landing.hero.ctaPrimary')}
          </Link>
        </div>
      </div>
    </header>
  );
}
