import type { ReactNode } from 'react';

/**
 * One illustration, with a light-plate twin the CSS swaps in.
 *
 * The landing loop art is line work on a `#121212` field. Dropped unchanged onto a white page
 * it is a black rectangle floating in the layout - the exact defect `BrandMark` already solved
 * for the logo with `brand-mark-on-light.png`, and this component follows that precedent.
 *
 * Both plates are rendered and CSS shows one, because the theme is a *class* on `<html>`
 * rather than `prefers-color-scheme`: the server cannot know the persisted theme at render
 * time, so `<picture><source media>` cannot choose, and picking in JS would flash the wrong
 * plate on first paint - the very thing the anti-flash boot script exists to prevent.
 *
 * The cost is one extra render target per illustration, and it is paid on every visit:
 * `display: none` hides a plate from the layout and from assistive technology, but it does
 * **not** stop the browser from fetching it, so both files travel. They are small (the loop
 * pair is ~81 KB + ~80 KB) and the budgets in `tests/unit/landing/assets.test.ts` account for
 * both. The two rendered plates (`hero-evolution.png`, `rsi-forge.png`) do not come through
 * here: a 3D render has no light twin and sits in a dark stage in either theme.
 */

interface ThemedImageProps {
  /** Dark-plate `src`; the light twin is derived by inserting `-on-light` before the suffix. */
  readonly src: string;
  /** `@2x` candidate for the dark plate; the light twin is derived the same way. */
  readonly highDensitySrc?: string;
  readonly width: number;
  readonly height: number;
  readonly alt: string;
  readonly sizes?: string;
  /** `eager` only for the hero: everything else is below the fold. */
  readonly loading: 'eager' | 'lazy';
  readonly fetchPriority?: 'high';
  readonly className?: string;
}

/** `/landing/rsi-loop.png` -> `/landing/rsi-loop-on-light.png`; `@2x` keeps its suffix. */
export function lightPlateSrc(src: string): string {
  const at2x = src.endsWith('@2x.png');
  const base = at2x ? src.slice(0, -'@2x.png'.length) : src.slice(0, -'.png'.length);
  return `${base}-on-light${at2x ? '@2x' : ''}.png`;
}

export function ThemedImage({
  src,
  highDensitySrc,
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
        srcSet={highDensitySrc ? `${src} ${width}w, ${highDensitySrc} ${width * 1.5}w` : undefined}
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
        srcSet={
          highDensitySrc
            ? `${lightPlateSrc(src)} ${width}w, ${lightPlateSrc(highDensitySrc)} ${width * 1.5}w`
            : undefined
        }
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
