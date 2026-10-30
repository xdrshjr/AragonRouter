import type { Metadata, Viewport } from 'next';
import { THEME_BOOT_SCRIPT } from '@/components/console/theme';
import './globals.css';

/**
 * Root layout for the whole application.
 *
 * Two details matter:
 *  - `className="dark"` on `<html>` matches the dark C10 palette in `:root`, so the
 *    very first paint is dark even before the inline boot script runs;
 *  - the boot script reads `localStorage` and applies the stored theme *before*
 *    the body is parsed, which is what removes the light/dark flash on reload.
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
export const metadata: Metadata = {
  title: {
    default: 'AragonRouter console',
    template: '%s · AragonRouter',
  },
  description:
    'Admin console for AragonRouter: relay API keys, upstream providers, request logs and usage.',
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
    title: 'AragonRouter console',
    description:
      'Self-hosted Anthropic and OpenAI compatible relay: API keys, upstream providers, '
      + 'request logs and usage.',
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

export default function RootLayout({ children }: { children: React.ReactNode }): React.ReactNode {
  return (
    <html lang="en" className="dark" suppressHydrationWarning>
      <head>
        {/* Anti-flash: runs before the body renders. Constant string, no interpolation. */}
        <script
          dangerouslySetInnerHTML={{ __html: THEME_BOOT_SCRIPT }}
          suppressHydrationWarning
        />
      </head>
      <body className="min-h-screen bg-bg text-text antialiased">{children}</body>
    </html>
  );
}
