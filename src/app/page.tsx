import type { Metadata } from 'next';
import { LandingBenchmarks } from '@/components/landing/LandingBenchmarks';
import { LandingClosing } from '@/components/landing/LandingClosing';
import { LandingFooter } from '@/components/landing/LandingFooter';
import { LandingHeader } from '@/components/landing/LandingHeader';
import { LandingHexagon } from '@/components/landing/LandingHexagon';
import { LandingHero } from '@/components/landing/LandingHero';
import { LandingPlatform } from '@/components/landing/LandingPlatform';
import { LandingProof } from '@/components/landing/LandingProof';
import { LandingQuickStart } from '@/components/landing/LandingQuickStart';
import { LandingRsi } from '@/components/landing/LandingRsi';
import { resolveRequestOrigin } from '@/gateway-origin/server';
import { getServerTranslator } from '@/i18n/server';

/**
 * `/` - the landing page.
 *
 * A server component with no data of its own: no database call, no upstream request, no
 * session probe. The language is resolved once here (`getServerTranslator`) and the
 * translator is passed down as a prop; passing a function between server components is
 * legal, and doing it once keeps "where does this sentence come from" answerable.
 *
 * The ten sections are ordered as one argument. Evidence first (`#benchmarks`), then what the
 * evidence is made of (`#hexagon`), then how it happens (`#rsi`); only after that the rest of
 * the platform, what can be counted in this repository, and the way in. `ANCHORS` in
 * `landing-content.ts` lists the five anchored sections in this same order.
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
  const title = t('landing.meta.title');
  const description = t('landing.meta.description');
  const origin = await resolveRequestOrigin();
  return {
    title,
    description,
    metadataBase: origin ? new URL(origin) : undefined,
    alternates: { canonical: '/' },
    /**
     * The whole `openGraph` object has to be repeated here. Next replaces metadata field by
     * field rather than deep-merging it, so a page that sets `openGraph` discards the root
     * layout's entire block - `images` included - and a shared link would lose its card.
     *
     * The shared preview uses the switchboard artwork and the product wordmark at 1200x630.
     *
     * `alt` is the one deliberate literal in this file. It is a metadata field read by a
     * crawler, never rendered on the page, and its value is the product name, which is the
     * same string in both shipped languages; putting it in the dictionary would create a
     * key whose Chinese value equals its English one, which
     * `tests/ui/i18n-dictionary.test.ts` rejects as untranslated.
     */
    openGraph: {
      type: 'website',
      siteName: 'AragonRouter',
      url: '/',
      title,
      description,
      images: [{ url: '/landing/open-graph.jpg', width: 1200, height: 630, alt: 'AragonRouter' }],
    },
    /**
     * X, Slack and most chat clients prefer `twitter:*` over Open Graph when it is present,
     * and the large-image card is the one that shows a 1.91:1 picture at full width. Without
     * this block those clients fell back to the Open Graph tags, which is exactly the path
     * that had no usable card at all.
     */
    twitter: {
      card: 'summary_large_image',
      title,
      description,
      images: ['/landing/open-graph.jpg'],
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
  // The footer's language switch has to know which language is already active, so the
  // resolved locale travels with the translator - one request, one resolution.
  const { locale, t } = await getServerTranslator();
  return (
    <>
      <a href="#main" className="skip-link">
        {t('shell.skipToContent')}
      </a>
      <LandingHeader t={t} />
      <main id="main">
        <LandingHero t={t} />
        <LandingBenchmarks t={t} />
        <LandingHexagon t={t} />
        <LandingRsi t={t} />
        <LandingPlatform t={t} />
        <LandingProof t={t} />
        <LandingQuickStart t={t} />
        <LandingClosing t={t} />
      </main>
      <LandingFooter t={t} locale={locale} />
    </>
  );
}
