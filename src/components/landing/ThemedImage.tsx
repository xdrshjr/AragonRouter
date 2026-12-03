import type { ReactNode } from 'react';

/** The active theme is a class on the document root. CSS selects one of two
 * transparent exports with the same framing, including on the first paint.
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
