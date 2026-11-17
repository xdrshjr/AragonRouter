/**
 * Geometry of the header's action buttons, shared by all three.
 *
 * The theme switch, the language switch and Sign out sit in the same 56px bar, so they
 * have to read as one control group: same variant, same size, same icon size, same radius
 * and spacing. Each of those used to be written out per component, which is exactly how
 * the old theme button drifted into a 36px bordered square that looked nothing like the
 * ghost button next to it. One constant per dimension means they cannot drift again
 * (`header-actions.test.tsx` pins that every button imports them).
 */

/** `Button` variant: no fill, no border, muted text, surface on hover. */
export const HEADER_ACTION_VARIANT = 'ghost' as const;

/** `Button` size: `h-8 px-3 text-xs gap-1.5` - the same box as Sign out. */
export const HEADER_ACTION_SIZE = 'sm' as const;

/** Icon size in pixels for every header action (the `sm` button's natural size). */
export const HEADER_ACTION_ICON_SIZE = 14;

/**
 * Class of the text inside a header action: gone below `sm` (640px), where the action is
 * its icon and nothing else. Three labelled buttons need ~230px, which on a 360px phone left
 * the page title two letters of room. The button keeps its `aria-label` and `title`, because
 * a hidden word is no accessible name.
 */
export const HEADER_ACTION_LABEL_CLASS = 'hidden sm:inline';

/**
 * Padding of a header action: tighter than the `sm` button's `px-3` below `sm`, so an
 * icon-only button is a 32px square instead of a 40px one. `tailwind-merge` in `Button` lets
 * it replace the size's own `px-3`.
 */
export const HEADER_ACTION_COMPACT_CLASS = 'px-2 sm:px-3';

/**
 * Hairline between the device preferences (theme, language) and the identity group.
 * Decorative only: it is `aria-hidden` and hidden below `sm`, where the identity group is.
 */
export const HEADER_DIVIDER_CLASS = 'hidden h-4 w-px shrink-0 bg-border sm:block';
