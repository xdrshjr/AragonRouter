import Link from 'next/link';
import { ThemeToggle } from '@/components/console/ThemeToggle';
import { BrandMark } from '@/components/brand/BrandMark';
import { ANCHORS, CTA_HEADER, PATHS } from '@/components/landing/landing-content';
import type { Translate } from '@/i18n/types';

/**
 * The landing page header: brand, five anchors, the two public pages, one CTA.
 *
 * No hamburger and no drawer. A five-item anchor list does not justify a client component
 * with its own focus trap, and the visitor's real first action on a narrow screen is the call
 * to action - which stays visible at every width. Below `xl` the anchors therefore become a
 * second row that scrolls sideways (`order-last w-full overflow-x-auto`) instead of vanishing:
 * a phone visitor used to get no in-page navigation at all, and "the whole section list is
 * hidden" is not a responsive design, it is a missing feature.
 *
 * The row merges into the main line at `xl` (1280px) and not at `md`: with five anchors the
 * single line needs about 1014px once the brand, the two public links and the call to action
 * are counted, and a line 10px from wrapping wraps the moment a translation runs a word long.
 * The price is a two-row header between 768px and 1279px, traded for keeping both public pages
 * reachable at every width.
 *
 * One `<nav>` and not two: the same links rendered twice - once for the row, once for a
 * drawer - would be announced as two landmarks with the same name.
 *
 * The CTA is a `Link` carrying {@link CTA_HEADER} (36 px, the console topbar's height), not
 * the `Button` primitive: `Button` renders a `<button>` and has no `href`.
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
      <div
        className="relative mx-auto flex w-full max-w-console flex-wrap items-center gap-x-2 gap-y-1
          px-4 py-3 sm:gap-x-4 sm:px-6 lg:px-8"
      >
        <Link
          href="/"
          aria-label={t('shell.brand.home')}
          className="flex min-w-0 items-center rounded-md max-[360px]:max-w-24
            focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2
            focus-visible:outline-brand"
        >
          <BrandMark size={28} withWordmark />
        </Link>

        <nav
          aria-label={t('landing.nav.label')}
          className="order-last flex w-full gap-6 overflow-x-auto pb-3 text-sm
            xl:order-none xl:w-auto xl:items-center xl:pb-0"
        >
          {ANCHORS.map((anchor) => (
            <a
              key={anchor.id}
              href={`#${anchor.id}`}
              className="whitespace-nowrap text-sm text-muted transition-colors duration-150
                ease-console hover:text-text"
            >
              {t(anchor.labelKey)}
            </a>
          ))}
        </nav>

        <div className="ml-auto flex items-center gap-1 sm:gap-3">
          <ThemeToggle />
          <Link
            href={PATHS.docs}
            className="hidden text-sm text-muted transition-colors duration-150 ease-console
              hover:text-text sm:inline"
          >
            {t('landing.footer.docs')}
          </Link>
          <Link
            href={PATHS.install}
            className="hidden text-sm text-muted transition-colors duration-150 ease-console
              hover:text-text lg:inline"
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
