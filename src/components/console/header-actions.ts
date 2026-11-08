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
 * Hairline between the device preferences (theme, language) and the identity group.
 * Decorative only: it is `aria-hidden` and hidden below `sm`, where the identity group is.
 */
export const HEADER_DIVIDER_CLASS = 'hidden h-4 w-px shrink-0 bg-border sm:block';
