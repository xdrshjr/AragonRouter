import type { Metadata } from 'next';
import { LandingClosing } from '@/components/landing/LandingClosing';
import { LandingFooter } from '@/components/landing/LandingFooter';
import { LandingHeader } from '@/components/landing/LandingHeader';
import { LandingHero } from '@/components/landing/LandingHero';
import { LandingPlatform } from '@/components/landing/LandingPlatform';
import { LandingProof } from '@/components/landing/LandingProof';
import { LandingQuickStart } from '@/components/landing/LandingQuickStart';
import { LandingRsi } from '@/components/landing/LandingRsi';
import { getServerTranslator } from '@/i18n/server';

/**
 * `/` - the landing page.
 *
 * A server component with no data of its own: no database call, no upstream request, no
 * session probe. The language is resolved once here (`getServerTranslator`) and the
 * translator is passed down as a prop; passing a function between server components is
 * legal, and doing it once keeps "where does this sentence come from" answerable.
 *
 * Two omissions are deliberate:
 *
 *  - no `export const dynamic = 'force-static'`. The root layout reads `cookies()`, so the
 *    whole tree already renders per request; declaring it static here would be a comment
 *    that lies. `/login` writes `force-dynamic` because that page really does choose it.
 *  - no `<AuthProvider>` and no fetch. A guest opening the site therefore sends zero
 *    requests to `/api/**`. The cost is that the header cannot greet a signed-in user,
 *    which is why it does not try to.
 */
export async function generateMetadata(): Promise<Metadata> {
  const { t } = await getServerTranslator();
  /**
   * The root layout's `%s · AragonRouter` template does **not** reach this page: a template
   * applies to the segments *below* the layout that declares it, and `app/page.tsx` sits in
   * the root segment itself (verified against the running build - `/console` gets
   * "Overview · AragonRouter", `/` got the bare string). So the brand suffix is applied here
   * from the same dictionary key the layout uses, which keeps one source of truth for it.
   */
  const title = t('meta.site.titleTemplate').replace('%s', t('landing.meta.title'));
  const description = t('landing.meta.description');
  return {
    title,
    description,
    alternates: { canonical: '/' },
    /**
     * The whole `openGraph` object has to be repeated here. Next replaces metadata field by
     * field rather than deep-merging it, so a page that sets `openGraph` discards the root
     * layout's entire block - `images` included - and a shared link would lose its card.
     * This is the same 512px master the root layout and `BrandMark` point at.
     */
    openGraph: {
      type: 'website',
      siteName: 'AragonRouter',
      url: '/',
      title,
      description,
      images: [{ url: '/brand-mark.png', width: 512, height: 512, alt: 'AragonRouter' }],
    },
    /**
     * The root layout asks search engines to stay out (the conservative choice for a
     * self-hosted console). The landing page is the one surface meant to be found, so it
     * opts back in. A private deployment only has to delete this line to inherit `noindex`
     * again - no environment variable is involved.
     */
    robots: { index: true, follow: true },
  };
}

export default async function LandingPage(): Promise<React.ReactNode> {
  const { t } = await getServerTranslator();
  return (
    <>
      <a href="#main" className="skip-link">
        {t('shell.skipToContent')}
      </a>
      <LandingHeader t={t} />
      <main id="main">
        <LandingHero t={t} />
        <LandingPlatform t={t} />
        <LandingRsi t={t} />
        <LandingProof t={t} />
        <LandingQuickStart t={t} />
        <LandingClosing t={t} />
      </main>
      <LandingFooter t={t} />
    </>
  );
}
