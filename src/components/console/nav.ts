import type { MessageKey } from '@/i18n/types';
import {
  BookOpen,
  Download,
  Blocks,
  Boxes,
  BrainCircuit,
  Clapperboard,
  CreditCard,
  Globe2,
  KeyRound,
  KeySquare,
  LayoutDashboard,
  Receipt,
  Route,
  ScrollText,
  Server,
  Settings2,
  Sparkles,
  Users,
  Wand2,
  Workflow,
  type LucideIcon,
} from 'lucide-react';

/** Console base path, including the public reference and account-scoped pages. */
export const CONSOLE_BASE_PATH = '/console';

/** Dedicated login route; documentation is also available without a session. */
export const LOGIN_PATH = '/login';

export interface NavItem {
  /** Public reference pages can render before session resolution. */
  public?: boolean;
  placement?: 'main' | 'bottom';
  href: string;
  /** Sidebar and topbar label, as an i18n key (never resolved here). */
  labelKey: MessageKey;
  /** Short description used as the topbar subtitle, as an i18n key. */
  hintKey: MessageKey;
  icon: LucideIcon;
  /** Exact match only (the overview page must not stay active on its children). */
  exact: boolean;
  /**
   * True for entries that only an `admin` may see and enter (C-SHELL).
   *
   * The marker is the shell's *only* way of saying "administrator surface": the page
   * manages the whole instance (`/api/admin/**`, which answers 403 for a member), so a
   * link in a member's rail would be a dead end and the panel behind it would render
   * nothing but refusals.
   */
  adminOnly?: boolean;
  /**
   * True for entries any signed-in account may see and enter, `member` included
   * (C-SHELL).
   *
   * This is the counterpart of {@link NavItem.adminOnly}, not a synonym for "admin":
   * the page reads the caller's own data (`/api/me/**`) or a value the session probe
   * already delivered, so a member is a legitimate visitor. A guest still does not see
   * it - without an account there is nothing to scope the page to.
   */
  requiresAuth?: boolean;
}

/**
 * Sidebar order, also used to resolve the current page title in the topbar.
 *
 * Every entry carries exactly one marker (C-SHELL), so the rail, the shell gate and the
 * panels cannot disagree about who may use a page:
 *
 *  - `public`       - the exact documentation page, including unresolved sessions.
 *  - `requiresAuth` - any signed-in account, `member` included: `/console` (own usage
 *    summary), `/console/logs`, `/console/models`, `/console/settings`, `/console/my-keys`,
 *    `/console/billing`.
 *  - `adminOnly`    - administrators only: `/console/keys`, `/console/providers`,
 *    `/console/routes`, `/console/users`, `/console/subscriptions` manage the whole instance and read the
 *    administrator API.
 */
export const NAV_ITEMS: readonly NavItem[] = [
  {
    href: CONSOLE_BASE_PATH,
    labelKey: 'nav.overview.label',
    hintKey: 'nav.overview.hint',
    icon: LayoutDashboard,
    exact: true,
    requiresAuth: true,
  },
  {
    href: `${CONSOLE_BASE_PATH}/keys`,
    labelKey: 'nav.keys.label',
    hintKey: 'nav.keys.hint',
    icon: KeyRound,
    exact: false,
    adminOnly: true,
  },
  {
    href: `${CONSOLE_BASE_PATH}/providers`,
    labelKey: 'nav.providers.label',
    hintKey: 'nav.providers.hint',
    icon: Server,
    exact: false,
    adminOnly: true,
  },
  {
    /**
     * C-EGRESS: the exit side of the same question the entry above answers. It sits next to
     * `Providers` because "which upstream" and "which socket does the call leave from" are
     * read together, and it is `adminOnly` for the same reason: the page manages the whole
     * instance through `/api/admin/airports/**`.
     */
    href: `${CONSOLE_BASE_PATH}/airports`,
    labelKey: 'nav.airports.label',
    hintKey: 'nav.airports.hint',
    icon: Globe2,
    exact: false,
    adminOnly: true,
  },
  {
    href: `${CONSOLE_BASE_PATH}/models`,
    labelKey: 'nav.models.label',
    hintKey: 'nav.models.hint',
    icon: Boxes,
    exact: false,
    requiresAuth: true,
  },
  {
    href: `${CONSOLE_BASE_PATH}/media`,
    labelKey: 'nav.media.label',
    hintKey: 'nav.media.hint',
    icon: Clapperboard,
    exact: false,
    requiresAuth: true,
  },
  {
    /** The member's own Agent augmentations: genes, memories, inbox, activity. */
    href: `${CONSOLE_BASE_PATH}/agent`,
    labelKey: 'nav.agent.label',
    hintKey: 'nav.agent.hint',
    icon: BrainCircuit,
    exact: false,
    requiresAuth: true,
  },
  {
    /**
     * The platform skill library: a member edits their own skills; an administrator also
     * sees the platform library, the review queue, the settings, the dry run and the
     * statistics. `requiresAuth` because the member surface reads `/api/me/skills/**`; the
     * panel splits by role before any request is issued.
     */
    href: `${CONSOLE_BASE_PATH}/skills`,
    labelKey: 'nav.skills.label',
    hintKey: 'nav.skills.hint',
    icon: Wand2,
    exact: false,
    requiresAuth: true,
  },
  {
    /**
     * Graph workflows (spec GW §7): a member configures their own graphs; an administrator
     * additionally manages the platform templates and the switches. `requiresAuth` because the
     * feature's member surface reads `/api/me/graphs/**` - the panel splits by role before any
     * request is issued, exactly like the skill library.
     */
    href: `${CONSOLE_BASE_PATH}/graphs`,
    labelKey: 'nav.graphs.label',
    hintKey: 'nav.graphs.hint',
    icon: Workflow,
    exact: false,
    requiresAuth: true,
  },
  {
    href: `${CONSOLE_BASE_PATH}/routes`,
    labelKey: 'nav.routes.label',
    hintKey: 'nav.routes.hint',
    icon: Route,
    exact: false,
    adminOnly: true,
  },
  {
    /** The media counterpart of `Routes`: which upstreams serve image, video, speech, search. */
    href: `${CONSOLE_BASE_PATH}/capabilities`,
    labelKey: 'nav.capabilities.label',
    hintKey: 'nav.capabilities.hint',
    icon: Blocks,
    exact: false,
    adminOnly: true,
  },
  {
    /** The Agent layer's counterpart of `Capabilities`: per-model switches, fast model, quotas. */
    href: `${CONSOLE_BASE_PATH}/intelligence`,
    labelKey: 'nav.intelligence.label',
    hintKey: 'nav.intelligence.hint',
    icon: Sparkles,
    exact: false,
    adminOnly: true,
  },
  {
    href: `${CONSOLE_BASE_PATH}/logs`,
    labelKey: 'nav.logs.label',
    hintKey: 'nav.logs.hint',
    icon: ScrollText,
    exact: false,
    requiresAuth: true,
  },
  {
    href: `${CONSOLE_BASE_PATH}/users`,
    labelKey: 'nav.users.label',
    hintKey: 'nav.users.hint',
    icon: Users,
    exact: false,
    adminOnly: true,
  },
  {
    /** Every member's subscription, orders, the plan catalog and the audit trail. */
    href: `${CONSOLE_BASE_PATH}/subscriptions`,
    labelKey: 'nav.subscriptions.label',
    hintKey: 'nav.subscriptions.hint',
    icon: Receipt,
    exact: false,
    adminOnly: true,
  },
  {
    href: `${CONSOLE_BASE_PATH}/my-keys`,
    labelKey: 'nav.myKeys.label',
    hintKey: 'nav.myKeys.hint',
    icon: KeySquare,
    exact: false,
    requiresAuth: true,
  },
  {
    /** The member's own plan, usage, checkout and orders (`/api/me/subscription|orders`). */
    href: `${CONSOLE_BASE_PATH}/billing`,
    labelKey: 'nav.billing.label',
    hintKey: 'nav.billing.hint',
    icon: CreditCard,
    exact: false,
    requiresAuth: true,
  },
  {
    href: `${CONSOLE_BASE_PATH}/install`,
    labelKey: 'nav.install.label',
    hintKey: 'nav.install.hint',
    icon: Download,
    exact: true,
    public: true,
    placement: 'bottom',
  },
  {
    href: `${CONSOLE_BASE_PATH}/docs`,
    labelKey: 'nav.docs.label',
    hintKey: 'nav.docs.hint',
    icon: BookOpen,
    exact: true,
    public: true,
    placement: 'bottom',
  },
  {
    href: `${CONSOLE_BASE_PATH}/settings`,
    labelKey: 'nav.settings.label',
    hintKey: 'nav.settings.hint',
    icon: Settings2,
    placement: 'bottom',
    exact: false,
    requiresAuth: true,
  },
];

/**
 * Who is looking at the rail (C-NAV).
 *
 * Both flags are needed and neither can be derived from the other: a guest and a
 * member are both "not an admin", but a guest must not see `requiresAuth` entries
 * either.
 */
export interface NavVisibility {
  isAdmin: boolean;
  isAuthenticated: boolean;
}

/** True when `item` may be shown to this visitor. */
export function isNavItemVisible(item: NavItem, visibility: NavVisibility): boolean {
  if (item.adminOnly === true) return visibility.isAdmin;
  if (item.requiresAuth === true) return visibility.isAuthenticated;
  return true;
}

/**
 * The navigation entries one visitor may see.
 *
 * A `member` sees public and `requiresAuth` entries, and none of the `adminOnly`
 * entries that manage the whole instance. A guest sees the public reference only. Gated
 * entries are removed entirely rather than rendered disabled: a link to a page the
 * visitor cannot use is worse than no link.
 */
export function visibleNavItems(visibility: NavVisibility): NavItem[] {
  return NAV_ITEMS.filter((item) => isNavItemVisible(item, visibility));
}

/**
 * True when `pathname` belongs to `href`.
 * Entries marked `exact`, including the overview and public reference, match only
 * their own pathname; other entries also match their children.
 */
export function isActivePath(
  pathname: string | null | undefined,
  href: string,
  exact = false,
): boolean {
  if (typeof pathname !== 'string' || pathname.length === 0) return false;
  // Trailing slashes are accepted by Next; compare without them.
  const current = pathname.length > 1 && pathname.endsWith('/') ? pathname.slice(0, -1) : pathname;
  if (current === href) return true;
  if (exact) return false;
  return current.startsWith(`${href}/`);
}

/** The nav item a pathname belongs to, or `null` for an unknown console path. */
export function findNavItemOrNull(pathname: string | null | undefined): NavItem | null {
  for (const item of NAV_ITEMS) {
    if (isActivePath(pathname, item.href, item.exact)) return item;
  }
  return null;
}

/** Resolve the nav item for a pathname, falling back to the overview entry. */
export function findNavItem(pathname: string | null | undefined): NavItem {
  const item = findNavItemOrNull(pathname);
  if (item) return item;
  const fallback = NAV_ITEMS[0];
  if (!fallback) throw new Error('NAV_ITEMS must not be empty');
  return fallback;
}

/**
 * What the console shell renders in the panel area (C-SHELL).
 *
 *  - `sign-in`        - nobody is signed in: the sign-in mask asks for an account.
 *  - `admin-required` - a signed-in `member` reached a page that manages the whole
 *                       instance (`adminOnly`, e.g. `/console/users`) or a path this
 *                       shell does not register. Those endpoints answer 403 for the
 *                       role, so the shell names the reason instead of mounting a panel
 *                       that could only fail.
 *  - `open`           - render the page: an administrator everywhere, a member on every
 *                       registered non-administrator surface.
 *
 * The rule lives here, next to the markers it reads, so the rail and the panel area
 * cannot disagree about who may use what.
 */
export type ShellAccess = 'sign-in' | 'admin-required' | 'open';

/**
 * Decide what the shell shows for `pathname`.
 *
 * Public pages are open to every visitor. For account pages, `requiresAuth` grants a
 * member access using the same marker the rail filters on - a page the sidebar offers
 * a member is exactly a page the shell mounts for them. Other pages remain closed:
 *
 *  - an `adminOnly` entry manages the whole instance (`/api/admin/**` answers 403), so
 *    the member gets the "administrator access required" mask;
 *  - an unknown console path is treated the same way. It is not registered as a
 *    member surface, so the strict answer is the only safe one - a page meant for
 *    members has to declare `requiresAuth` in {@link NAV_ITEMS} to be reachable.
 *
 * A guest is asked to sign in outside exact public pages, including unknown paths.
 * An administrator is open everywhere.
 */
export function resolveShellAccess(
  pathname: string | null | undefined,
  visibility: NavVisibility,
): ShellAccess {
  if (isPublicConsolePath(pathname)) return 'open';
  if (!visibility.isAuthenticated) return 'sign-in';
  if (visibility.isAdmin) return 'open';
  const item = findNavItemOrNull(pathname);
  if (item === null) return 'admin-required';
  return item.adminOnly === true ? 'admin-required' : 'open';
}

/** Only an explicitly registered public page bypasses the session mask. */
export function isPublicConsolePath(pathname: string | null | undefined): boolean {
  return findNavItemOrNull(pathname)?.public === true;
}

/**
 * Site-level destinations a guest may reach without signing in.
 *
 * Only the marketing root. `NAV_ITEMS` is a console registry, so `/` cannot be declared
 * public there without pretending it is a console page; without this exemption the rail's
 * wordmark - which points at `/` - would answer a guest with the sign-in dialog instead of
 * the landing page, and "the logo goes home" would only hold for signed-in accounts.
 */
const UNGUARDED_SITE_PATHS: ReadonlySet<string> = new Set(['/']);

/** Decide a guest navigation using the actual same-origin anchor URL. */
export function shouldGuardConsoleNavigation(
  href: string,
  currentOrigin: string,
  isGuest: boolean,
): boolean {
  if (!isGuest) return false;
  try {
    const url = new URL(href, currentOrigin);
    if (url.origin !== currentOrigin) return true;
    return !UNGUARDED_SITE_PATHS.has(url.pathname) && !isPublicConsolePath(url.pathname);
  } catch {
    return true;
  }
}

/**
 * Sanitise the `?next=` value after a login redirect.
 *
 * Only a same-origin absolute path is accepted: `//evil.example`, `https://...`,
 * backslashes and `/\` variants are all rejected, which keeps `/login?next=` from
 * becoming an open redirect. The login page itself is never a valid target.
 */
export function sanitizeNextPath(
  value: string | null | undefined,
  fallback: string = CONSOLE_BASE_PATH,
): string {
  if (typeof value !== 'string') return fallback;
  const candidate = value.trim();
  if (candidate.length === 0 || candidate.length > 512) return fallback;
  if (!candidate.startsWith('/')) return fallback;
  // `//host` and `/\host` are protocol-relative URLs in browsers.
  if (candidate.startsWith('//') || candidate.startsWith('/\\')) return fallback;
  if (candidate.includes('\\')) return fallback;
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f]/.test(candidate)) return fallback;
  if (
    candidate === LOGIN_PATH ||
    candidate.startsWith(`${LOGIN_PATH}?`) ||
    candidate.startsWith(`${LOGIN_PATH}/`)
  ) {
    return fallback;
  }
  return candidate;
}
