import type { ReactNode } from 'react';

/**
 * One illustration, with a light-plate twin the CSS swaps in.
 *
 * Both files are **alpha plates**: `colour type 6` PNGs whose field is exactly transparent, so
 * the art lands directly on `--bg` - `#121212` in the dark theme, `#ffffff` in the light one -
 * with no border, no shadow and no dark stage to explain a rectangle that is no longer there.
 * The light plate is not a second drawing: alpha and every grey are copied verbatim, and only
 * the jade is repainted to the darker accent the light theme uses (`#3ecf8e` is 1.9:1 on white;
 * `--brand` there is `#0a7448`, 5.83:1). `design/build-landing-assets.py` documents the pixel
 * contract and `tests/unit/landing/assets.test.ts` re-asserts it.
 *
 * Both plates are rendered and CSS shows one, because the theme is a *class* on `<html>` rather
 * than `prefers-color-scheme`: the server cannot know the persisted theme at render time, so
 * `<picture><source media>` cannot choose, and picking in JS would flash the wrong plate on
 * first paint - the very thing the anti-flash boot script exists to prevent.
 *
 * The cost is one extra file per illustration, and it is paid on every visit: `display: none`
 * hides a plate from the layout and from assistive technology, but it does **not** stop the
 * browser from fetching it, so both travel. They are small (the loop pair is ~43 KB + ~38 KB)
 * and `tests/unit/landing/assets.test.ts` budgets both, with a separate ceiling for the two
 * eager hero plates. There is no `@2x` candidate on purpose: upscaling an alpha plate adds no
 * detail, spends the budget, and pushes pixels past the ink ceiling.
 */

interface ThemedImageProps {
  /** Dark-plate `src`; the light twin is derived by inserting `-on-light` before the suffix. */
  readonly src: string;
  readonly width: number;
  readonly height: number;
  readonly alt: string;
  readonly sizes?: string;
  /** `eager` only for the hero: everything else is below the fold. */
  readonly loading: 'eager' | 'lazy';
  readonly fetchPriority?: 'high';
  /** Layout only. A `border`, `shadow-*` or `bg-*` here re-creates the stage this replaces. */
  readonly className?: string;
}

/** `/landing/rsi-loop.png` -> `/landing/rsi-loop-on-light.png`. */
export function lightPlateSrc(src: string): string {
  return `${src.slice(0, -'.png'.length)}-on-light.png`;
}

export function ThemedImage({
  src,
  width,
  height,
  alt,
  sizes,
  loading,
  fetchPriority,
  className,
}: ThemedImageProps): ReactNode {
  return (
    <>
      <img
        data-plate="dark"
        src={src}
        sizes={sizes}
        width={width}
        height={height}
        loading={loading}
        fetchPriority={fetchPriority}
        decoding="async"
        alt={alt}
        className={`${className ?? ''} block [.light_&]:hidden`}
      />
      <img
        data-plate="light"
        src={lightPlateSrc(src)}
        sizes={sizes}
        width={width}
        height={height}
        loading={loading}
        decoding="async"
        alt={alt}
        className={`${className ?? ''} hidden [.light_&]:block`}
      />
    </>
  );
}
