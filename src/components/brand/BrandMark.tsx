/**
 * AragonRouter brand mark.
 *
 * Single source of truth for the product identity: the login card, the console
 * rail and the topbar all render this component, so the three surfaces cannot
 * drift apart (C-BRANDMARK-PROPS).
 *
 * Assets (C-BRAND-ASSETS, produced by `design/build-brand-assets.py`):
 *  - `/brand-mark.png`             512px master, the stable `src` anchor;
 *  - `/brand/brand-mark-256.png`   cheap variant for 12-40px UI usage;
 *  - `/brand/brand-mark-1024.png`  hi-dpi / large hero usage;
 *  - `/brand/brand-mark-on-light.png` the light-theme plate variant;
 *  - `/brand/wordmark.svg`         vector wordmark, light ink (#f5f5f5);
 *  - `/brand/wordmark-on-light.svg` same paths, dark ink (#121212).
 *
 * Why a plain `<img>` and not `next/image`: the bitmaps are pre-sized, already
 * optimised PNGs served from `public/`, so the component only needs a `srcSet`
 * width descriptor list - `next/image` would drag `sharp` into the production
 * runtime and re-encode files we ship at their final size. The trade-off is
 * losing the `@next/next/no-img-element` lint hint, which is why the reasoning is
 * recorded here.
 *
 * Why two `<img>` elements instead of one: the theme is a *class* on `<html>`
 * (`light` / `dark`, see `globals.css`), not `prefers-color-scheme`, so no
 * `<picture><source media>` can select the plate variant and the server cannot
 * know the persisted theme at render time. Both variants are therefore rendered
 * and CSS shows exactly one; picking in JS would flash the wrong plate on the
 * first paint, which is precisely what the anti-flash boot script prevents.
 * The cost is one extra (small, cacheable) variant request per page, which is the
 * only way to keep a near-black square off a white page without a hydration
 * round-trip.
 */

/** Rendered edge length in CSS pixels when the caller passes nothing. */
const DEFAULT_SIZE = 24;
/** Smallest edge we ever render: below this the glyph stops being legible. */
const MIN_SIZE = 12;
/** Largest edge we ever render: the 1024px master stays crisp, the plate square. */
const MAX_SIZE = 256;

/** Served from `public/brand-mark.png` (512x512, duotone-normalised). */
const BRAND_MARK_SRC = '/brand-mark.png';
/**
 * Width descriptors for the three shipped tiers. The 512px master doubles as the
 * `src` anchor (so the same file serves 128-256px at dpr 1-2), plus the 256px
 * candidate for 12-40px UI usage and the 1024px candidate for hi-dpi hero use.
 * Listing all three stops a 256px mark at dpr 2 from pulling the 1024px file.
 */
const BRAND_MARK_SRC_SET =
  `${BRAND_MARK_SRC} 512w, /brand/brand-mark-256.png 256w, /brand/brand-mark-1024.png 1024w`;
/**
 * Light-surface plate: same silhouette, no near-black square on a white page.
 * Only the 512px edition exists, so it is referenced without a `srcSet`.
 */
const BRAND_MARK_ON_LIGHT_SRC = '/brand/brand-mark-on-light.png';
/** Vector wordmark for the dark surface (ink `#f5f5f5`). */
const WORDMARK_SRC = '/brand/wordmark.svg';
/** Same glyph paths, ink `#121212`, for the light surface. */
const WORDMARK_ON_LIGHT_SRC = '/brand/wordmark-on-light.svg';

export interface BrandMarkProps {
  /** Rendered width/height in CSS pixels. Clamped to 12-256, defaults to 24. */
  size?: number;
  /** Renders the "AragonRouter" wordmark next to the mark. Defaults to false. */
  withWordmark?: boolean;
}

/**
 * Keep the mark square and on the pixel grid.
 *
 * A non-finite, non-positive or absurd `size` falls back to the default instead
 * of emitting `width="NaN"`; a finite one is rounded and clamped into
 * `MIN_SIZE..MAX_SIZE` so callers cannot ask for a 4px or 4000px logo.
 *
 * @param size Requested edge length in CSS pixels.
 * @returns An integer edge length between {@link MIN_SIZE} and {@link MAX_SIZE}.
 */
export function clampBrandSize(size: number): number {
  if (typeof size !== 'number' || !Number.isFinite(size)) return DEFAULT_SIZE;
  return Math.min(MAX_SIZE, Math.max(MIN_SIZE, Math.round(size)));
}

/** Wordmark geometry, derived from the mark so the lockup keeps its ratio. */
function wordmarkBox(dimension: number): { width: number; height: number } {
  const height = Math.max(12, Math.min(20, Math.round(dimension * 0.6)));
  // The shipped wordmark is ~5.9:1; a fixed ratio keeps the SVG from being
  // letterboxed (and therefore visually shrunk) inside a wrongly shaped box.
  return { width: Math.round(height * 5.9), height };
}

/** Mark + optional wordmark, laid out inline so any parent flex row can host it. */
export function BrandMark({ size = DEFAULT_SIZE, withWordmark = false }: BrandMarkProps) {
  const dimension = clampBrandSize(size);
  /**
   * With the wordmark the glyph is decorative - the text carries the name - so it
   * is hidden from assistive tech and gets an empty `alt`. On its own the mark is
   * the only accessible label, so it keeps a real one.
   */
  const alt = withWordmark ? '' : 'AragonRouter';
  const hiddenFromAt = withWordmark ? true : undefined;
  const box = wordmarkBox(dimension);

  return (
    // `min-w-0 max-w-full` lets a cramped parent (the console rail narrows to
    // 224px) shrink this row instead of pushing the nav out of the drawer.
    <span className="inline-flex min-w-0 max-w-full select-none items-center gap-2">
      {/*
        Dark plate. `block [.light_&]:hidden` hides it under `html.light`, and
        defaults to visible so a browser with the boot script blocked still sees
        the logo. `shrink-0` stops the flex row squashing the (square) mark.
      */}
      <img
        data-brand-plate="dark"
        src={BRAND_MARK_SRC}
        srcSet={BRAND_MARK_SRC_SET}
        sizes={`${dimension}px`}
        width={dimension}
        height={dimension}
        alt={alt}
        aria-hidden={hiddenFromAt}
        decoding="async"
        className="block shrink-0 rounded-[6px] [.light_&]:hidden"
        style={{ width: dimension, height: dimension }}
      />
      {/*
        Light plate, swapped in by the same class switch. No `srcSet`: only the
        512px edition is shipped for the light surface.
      */}
      <img
        data-brand-plate="light"
        src={BRAND_MARK_ON_LIGHT_SRC}
        width={dimension}
        height={dimension}
        alt={alt}
        aria-hidden={hiddenFromAt}
        decoding="async"
        className="hidden shrink-0 [.light_&]:block"
        style={{ width: dimension, height: dimension }}
      />
      {withWordmark ? (
        // `min-w-0 overflow-hidden` is the narrow-width policy: at 224-320px the
        // wordmark is clipped at its right edge rather than wrapping or pushing
        // the sibling controls out of the rail.
        <span className="min-w-0 overflow-hidden">
          <img
            data-brand-wordmark="dark"
            src={WORDMARK_SRC}
            width={box.width}
            height={box.height}
            alt=""
            aria-hidden="true"
            decoding="async"
            className="block max-w-full [.light_&]:hidden"
            style={{ width: box.width, height: box.height }}
          />
          <img
            data-brand-wordmark="light"
            src={WORDMARK_ON_LIGHT_SRC}
            width={box.width}
            height={box.height}
            alt=""
            aria-hidden="true"
            decoding="async"
            className="hidden max-w-full [.light_&]:block"
            style={{ width: box.width, height: box.height }}
          />
          {/* Both SVGs above are decorative, so the accessible name lives here once. */}
          <span className="sr-only">AragonRouter</span>
        </span>
      ) : null}
    </span>
  );
}
