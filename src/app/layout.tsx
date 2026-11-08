import type { Metadata, Viewport } from 'next';
import { THEME_BOOT_SCRIPT } from '@/components/console/theme';
import { LocaleProvider } from '@/i18n/LocaleProvider';
import { getServerTranslator, resolveRequestLocale } from '@/i18n/server';
import './globals.css';

/**
 * Root layout for the whole application.
 *
 * Three details matter:
 *  - `className="dark"` on `<html>` matches the dark C10 palette in `:root`, so the
 *    very first paint is dark even before the inline boot script runs;
 *  - the boot script reads `localStorage` and applies the stored theme *before*
 *    the body is parsed, which is what removes the light/dark flash on reload;
 *  - `lang` is decided on the **server**, from the `aragon_locale` cookie and then
 *    `Accept-Language`, so a Chinese browser receives Chinese HTML in the first byte.
 *    A client-side switch could only ever produce "English, then Chinese", because the
 *    copy lives in text nodes an inline script cannot rewrite before paint.
 *
 * Because the layout reads the request, it is dynamic. This project is a single-instance
 * self-hosted console with no CDN in front of it, `/login` was already `force-dynamic`
 * and every console page fetches its data on the client, so nothing visible changes.
 *
 * No `next/font` is used: C10 mandates the system font stack.
 *
 * Icons are produced by the App Router *file convention* only - no `icons` object is
 * declared below on purpose. A config `icons` value replaces the file-convention
 * links instead of merging with them (`resolve-metadata.js` only unshifts the
 * file-based icons when `metadata.icons` is unset), which would drop the
 * content-hashed favicon URL and force a second, hand-written copy of every entry.
 * The convention gives us both links for free:
 *  - `src/app/icon.png`       -> `<link rel="icon" type="image/png">`
 *  - `src/app/apple-icon.png` -> `<link rel="apple-touch-icon" sizes="180x180">`
 *    (SVG is not in `STATIC_METADATA_IMAGES.apple`, so both entries are PNG.)
 * Both PNGs are derived from the AI-generated master by `design/build-brand-assets.py`,
 * which projects the art onto the C10 duotone pair before downsampling.
 *
 * The Open Graph block below is the only place the brand is referenced from
 * metadata: it reuses the same 512px master the in-app `BrandMark` anchors to
 * (`/brand-mark.png`), so a shared link and the login card cannot show two
 * different logos. It deliberately stays out of `metadata.icons` - see above for
 * why the file convention must remain the single source of the favicon links.
 */
export async function generateMetadata(): Promise<Metadata> {
  const { t } = await getServerTranslator();
  return {
    title: {
      default: t('meta.site.defaultTitle'),
      template: t('meta.site.titleTemplate'),
    },
    description: t('meta.site.description'),
    applicationName: 'AragonRouter',
    /**
     * iOS standalone hints. `capable: true` emits
     * `<meta name="mobile-web-app-capable" content="yes">` plus the
     * `apple-mobile-web-app-title` / `-status-bar-style` tags; the home-screen tile
     * itself comes from the `apple-icon.png` file convention (see the doc block above).
     */
    appleWebApp: {
      capable: true,
      title: 'AragonRouter',
      statusBarStyle: 'black-translucent',
    },
    /**
     * Link previews reuse the shipped master instead of a second generated card, so
     * there is exactly one brand bitmap to regenerate. 512x512 is the square this
     * project actually has; scrapers that want 1.91:1 will centre-crop it.
     */
    openGraph: {
      type: 'website',
      siteName: 'AragonRouter',
      title: t('meta.site.openGraphTitle'),
      description: t('meta.site.openGraphDescription'),
      images: [
        {
          url: '/brand-mark.png',
          width: 512,
          height: 512,
          alt: 'AragonRouter',
        },
      ],
    },
    robots: { index: false, follow: false },
  };
}

/**
 * Browser chrome follows the active palette: the console ships a light theme, and
 * a `#121212` address bar above a white page is the same "near-black square on a
 * white surface" defect the brand art has to avoid. Next emits one `theme-color`
 * meta per entry with its `media` query, so the OS picks the right one.
 */
export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  themeColor: [
    { media: '(prefers-color-scheme: dark)', color: '#121212' },
    { media: '(prefers-color-scheme: light)', color: '#ffffff' },
  ],
  colorScheme: 'dark light',
};

export default async function RootLayout({
  children,
}: {
  children: React.ReactNode;
}): Promise<React.ReactNode> {
  const locale = await resolveRequestLocale();
  return (
    <html lang={locale} className="dark" suppressHydrationWarning>
      <head>
        {/* Anti-flash: runs before the body renders. Constant string, no interpolation. */}
        <script
          dangerouslySetInnerHTML={{ __html: THEME_BOOT_SCRIPT }}
          suppressHydrationWarning
        />
      </head>
      <body className="min-h-screen bg-bg text-text antialiased">
        <LocaleProvider initialLocale={locale}>{children}</LocaleProvider>
      </body>
    </html>
  );
}
