import Link from 'next/link';
import { BrandMark } from '@/components/brand/BrandMark';
import { FOOTER_LINKS } from '@/components/landing/landing-content';
import type { Translate } from '@/i18n/types';

/**
 * The footer: who this is, where to go, and what it does with your data.
 *
 * Three columns on `md`, one below. Two deliberate omissions: no `© 2026 <company>` line
 * and no privacy-policy or terms links. This project has no legal entity and no such
 * documents, so inventing them would be the one kind of copy a reader can catch you in.
 *
 * The security note is its own key rather than a reuse of `shell.footer.note`: that one
 * speaks to a signed-in console user ("this console never echoes a credential"), which is
 * not true of a page a visitor has not signed in to see.
 *
 * The link group is a `<nav>` of its own, and it is labelled differently from the header's
 * ("Footer navigation" vs "Landing navigation"): two landmarks sharing one accessible name
 * is announced as one indistinguishable "navigation" region, which is the one thing the
 * label exists to prevent.
 */
export function LandingFooter({ t }: { t: Translate }) {
  return (
    <footer className="border-t border-border bg-surface">
      <div className="mx-auto grid w-full max-w-console gap-8 px-6 py-12 md:grid-cols-[1.5fr_1fr_1fr] lg:px-8">
        <div>
          <BrandMark size={24} withWordmark />
          <p className="mt-3 max-w-[42ch] text-sm leading-[22px] text-muted">
            {t('shell.product.definition')}
          </p>
        </div>

        <nav aria-label={t('landing.footer.navLabel')}>
          <ul className="space-y-2">
            {FOOTER_LINKS.map((link) => (
              <li key={link.href}>
                <Link
                  href={link.href}
                  className="text-sm text-muted transition-colors duration-150 ease-console hover:text-text"
                >
                  {t(link.labelKey)}
                </Link>
              </li>
            ))}
          </ul>
        </nav>

        <p className="text-sm leading-[22px] text-muted">{t('landing.footer.security')}</p>
      </div>
      <div className="border-t border-border">
        <div className="mx-auto flex w-full max-w-console items-center gap-2 px-6 py-4 lg:px-8">
          <span aria-hidden="true" className="h-1 w-1 rounded-full bg-brand" />
          <p className="text-2xs text-muted">{t('landing.footer.builtWith')}</p>
        </div>
      </div>
    </footer>
  );
}
