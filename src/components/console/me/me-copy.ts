/**
 * Copy and DOM-free decisions of the member surface (`GET /api/me/**`).
 *
 * The three member panels and the member branch of the logs page repeat the same
 * four states (loading, empty, failure, loaded) and the same filter/paging rules.
 * Keeping those decisions here means:
 *   - a test can drive them without a DOM (this suite has no jsdom);
 *   - no two member screens can drift apart in wording or filter semantics;
 *   - the components below stay presentational.
 *
 * Nothing in this module performs a request. The only network-shaped import is the
 * `ApiError` type/guards from the single console client, so a failure rendered by a
 * member panel is described exactly like an administrator one.
 */

import {
  ADMIN_API_BASE,
  ME_API_BASE,
  SESSION_EXPIRED_MESSAGE,
  ApiError,
  describeApiFailure,
  isForbidden,
  type MyLogsQuery,
} from '@/components/console/api';
import type { BadgeTone } from '@/components/ui/Badge';
import {
  STATS_RANGES,
  type MyModelPublic,
  type StatsRange,
  type ThemeName,
  type UserSessionPublic,
  type UserTier,
} from '@/components/console/types';
import { tierLabel, tierSummary, tierTone } from '@/components/console/users/user-copy';

/** `range=7d` is the server default (C-ME-API); the UI starts where the API starts. */
export const DEFAULT_ME_RANGE: StatsRange = '7d';

/** Rows per page on the member log table. The API default is 50, the cap 200. */
export const ME_LOG_PAGE_SIZE = 25;

/** Debounce so typing a model name does not fire one request per keystroke. */
export const ME_LOG_FILTER_DEBOUNCE_MS = 300;

/** Shown when a failure carries no usable sentence of its own. */
export const ME_FAILURE_FALLBACK = 'The request could not be completed.';

/** Every member-visible failure ends here, so no panel invents its own wording. */
export const ME_USAGE_FAILURE_TITLE = 'Your usage is unavailable';
export const ME_LOGS_FAILURE_TITLE = 'Your request log is unavailable';
export const ME_MODELS_FAILURE_TITLE = 'Your model list is unavailable';
export const ME_SESSIONS_FAILURE_TITLE = 'Your devices are unavailable';

/**
 * Longest `model` filter `GET /api/me/logs` accepts (C-ME-API).
 *
 * It is the endpoint's own budget (`MAX_MODEL_FILTER_LENGTH`, the same 200 characters the
 * relay stores), and the console deliberately does not slice down to it: a longer filter is
 * a caller mistake the API answers with a readable `400`, whereas silently shortening it
 * would show an empty table for a model name that actually has rows. The shared
 * administrator helper in `log-query.ts` caps at 128 for its own select list and is not
 * reused here for exactly that reason.
 */
export const ME_MODEL_FILTER_MAX_LENGTH = 200;

/** Largest `status` the member endpoint's parser accepts (`^\d{1,3}$`). */
export const ME_LOG_STATUS_MAX = 999;

/**
 * Title for a member surface that has nobody to hand a 401 to.
 *
 * Inside `/console` a 401 belongs to the shell: the transport raises the expiry signal,
 * `AuthGuard` swaps the page for the guest view and opens the sign-in dialog, so the panel
 * renders nothing and no error card flashes behind the form. Rendered on its own (a
 * detached preview, an embed, a story) nothing raises that signal, and a blank surface is
 * the one outcome a member cannot act on - so the same failure card is shown with this
 * title instead. `describeMeFailure` already words the message ("Your session has
 * expired. Sign in again."), because the transport puts that sentence on every 401.
 */
export const ME_SESSION_EXPIRED_TITLE = 'Your session has expired';

export const ME_USAGE_EMPTY_TITLE = 'No usage in this window yet';
export const ME_USAGE_EMPTY_DESCRIPTION =
  'Requests made with one of your keys appear here within a second of being relayed.';

export const ME_LOGS_EMPTY_TITLE = 'No requests logged yet';
export const ME_LOGS_EMPTY_DESCRIPTION =
  'Once a client calls /api/v1/messages with one of your keys, the entry appears here.';
export const ME_LOGS_FILTERED_EMPTY_TITLE = 'No requests match these filters';
export const ME_LOGS_FILTERED_EMPTY_DESCRIPTION =
  'Clear the filters, or try another status code or model id.';

export const ME_MODELS_EMPTY_TITLE = 'No models are granted to your plan yet';
export const ME_MODELS_EMPTY_DESCRIPTION =
  'An administrator decides which catalog models each tier may call. Ask for a grant if this ' +
  'list should not be empty.';

/**
 * The one sentence every member sees about the read-only nature of the list.
 *
 * It names the 403 the relay answers, because that is the status a member meets in
 * their own application when they call a model the plan is not granted on.
 */
export const ME_MODELS_READ_ONLY_NOTE =
  'This list is read-only: only an administrator can change the catalog or the tier grants. ' +
  'A model your plan is not granted on answers 403 before the upstream is contacted.';

export const ME_SESSIONS_EMPTY_TITLE = 'No active sessions';
export const ME_SESSIONS_EMPTY_DESCRIPTION =
  'Every signed-in browser and device is listed here so you can sign one out without changing ' +
  'your password.';

export const ME_PASSWORD_DIALOG_TITLE = 'Change your password';
export const ME_PASSWORD_DIALOG_DESCRIPTION =
  'Your current password is required: a session cookie alone is not consent to change the ' +
  'credential. Every other device is signed out afterwards, this one stays signed in.';
export const ME_PASSWORD_SUCCESS_TITLE = 'Password changed';
export const ME_PASSWORD_SUCCESS_DESCRIPTION =
  'Your other devices were signed out. This session is still signed in.';
export const ME_PASSWORD_CURRENT_LABEL = 'Current password';
export const ME_PASSWORD_NEW_LABEL = 'New password';
export const ME_PASSWORD_CONFIRM_LABEL = 'Repeat the new password';
export const ME_PASSWORD_CONFIRM_MISMATCH = 'The two passwords do not match.';
export const ME_PASSWORD_CURRENT_REQUIRED = 'Enter your current password.';
export const ME_PASSWORD_CURRENT_MISMATCH = 'That is not your current password.';
export const ME_PASSWORD_THROTTLED =
  'Too many failed attempts. Wait a minute, then try again.';

export const ME_SESSION_REVOKE_TITLE = 'Sign this device out?';
export const ME_SESSION_REVOKE_SUCCESS_TITLE = 'Device signed out';
export const ME_SESSION_REVOKE_CURRENT_TITLE = 'Sign this device out and leave?';

/** Header of the account section; also the anchor the shell links to. */
export const ME_ACCOUNT_TITLE = 'Account settings';

/** Theme choices offered in the account panel (C10: dark is the default). */
export const ME_THEME_OPTIONS: readonly { value: ThemeName; label: string }[] = [
  { value: 'dark', label: 'Dark' },
  { value: 'light', label: 'Light' },
];

export function meThemeLabel(theme: ThemeName): string {
  return theme === 'light' ? 'Light' : 'Dark';
}

/**
 * True when a module string mentions an administrator route.
 *
 * Used by this work package's test as a guard against a member screen reaching the
 * administrator surface; it is exported (rather than inlined in the test) so the
 * definition of "the administrator surface" has exactly one home.
 */
export function isAdminApiPath(path: string): boolean {
  return path.startsWith(ADMIN_API_BASE);
}

/** True when a path belongs to the self-service surface (C-ME-API). */
export function isMeApiPath(path: string): boolean {
  return path.startsWith(ME_API_BASE);
}

/**
 * Operator copy for a failure on the member surface.
 *
 * A 403 there is not "you need to be an administrator" - the member *is* allowed on
 * this surface - so it is described as a refused scope instead of being translated
 * into the administrator notice `describeApiFailure` produces.
 *
 * @param cause - whatever the client threw (normally an `ApiError`)
 * @returns one readable sentence, never empty
 */
export function describeMeFailure(cause: unknown): string {
  if (isForbidden(cause)) {
    return 'This account may not read that data. Sign in again or ask an administrator.';
  }
  const message = describeApiFailure(cause).trim();
  return message.length > 0 ? message : ME_FAILURE_FALLBACK;
}

/** Wrap anything thrown into the `ApiError` the member panels keep in state. */
export function toMeApiError(cause: unknown, fallback = ME_FAILURE_FALLBACK): ApiError {
  if (cause instanceof ApiError) return cause;
  return new ApiError(cause instanceof Error ? cause.message : fallback, 0, 'network');
}

/**
 * Copy for a refused password change (`POST /api/auth/password`).
 *
 * The endpoint answers 400 with a machine sentence for the two cases a member can
 * actually hit ("current password is incorrect" and the shared login throttle) and
 * 401 only when the session itself is gone. Both of the first two are translated
 * here, because a form that echoes `current password is incorrect` reads like a
 * stack trace; everything else keeps the server's own wording via
 * {@link describeMeFailure}.
 *
 * @param cause - whatever the client threw
 * @returns one sentence, never empty
 */
export function describePasswordFailure(cause: unknown): string {
  // A 401 here means the cookie died between opening the form and submitting it; the
  // hook opens the sign-in dialog, and the inline line says the same thing.
  if (cause instanceof ApiError && cause.status === 401) return SESSION_EXPIRED_MESSAGE;
  const raw = cause instanceof Error ? cause.message : '';
  if (/current password is incorrect/i.test(raw)) return ME_PASSWORD_CURRENT_MISMATCH;
  if (/too many failed attempts/i.test(raw)) return ME_PASSWORD_THROTTLED;
  return describeMeFailure(cause);
}

/**
 * Coerce a stored/selected range into one the API publishes.
 *
 * C-ME-API falls back to `7d` for a missing or illegal value instead of answering
 * 400, so the UI drops an unknown value here rather than showing a range the server
 * silently replaced.
 */
export function normalizeMeRange(value: unknown): StatsRange {
  return (STATS_RANGES as readonly unknown[]).includes(value)
    ? (value as StatsRange)
    : DEFAULT_ME_RANGE;
}

/** The filters the member log page holds as strings (empty string = "any"). */
export interface MeLogFilterState {
  status: string;
  model: string;
}

/**
 * The `status` filter as `GET /api/me/logs` parses it: `''` or a decimal integer.
 *
 * The bound is the endpoint's (`^\d{1,3}$`, i.e. `0..999`), not the console's list of
 * well-known codes: a `0` written by a request that never got an answer, or a `600` from a
 * broken upstream, is a status a member may legitimately search for. Anything that is not
 * an integer cannot be expressed as an HTTP status at all, so it is dropped rather than
 * sent as a filter the API would refuse with `400`.
 */
export function normalizeMeLogStatus(value: string | null | undefined): string {
  if (typeof value !== 'string') return '';
  const trimmed = value.trim();
  if (!/^\d{1,3}$/.test(trimmed)) return '';
  const parsed = Number.parseInt(trimmed, 10);
  return parsed >= 0 && parsed <= ME_LOG_STATUS_MAX ? String(parsed) : '';
}

/**
 * The `model` filter as `GET /api/me/logs` parses it: trimmed, control characters gone,
 * no length cap (see {@link ME_MODEL_FILTER_MAX_LENGTH}).
 */
export function normalizeMeLogModel(value: string | null | undefined): string {
  if (typeof value !== 'string') return '';
  // Control characters must never reach a URL; everything else is the caller's filter.
  // eslint-disable-next-line no-control-regex
  return value.replace(/[\u0000-\u001f\u007f]/g, '').trim();
}

/** True when at least one filter is set, so an empty table can explain itself. */
export function hasMeLogFilters(filters: MeLogFilterState): boolean {
  return normalizeMeLogStatus(filters.status).length > 0 ||
    normalizeMeLogModel(filters.model).length > 0;
}

/**
 * Build the `MyLogsQuery` sent to `GET /api/me/logs`.
 *
 * `status` becomes a number or `null` (C-ME-API: an empty value means "every
 * status", a non-integer is a 400, so it is dropped here instead), `model` becomes a
 * trimmed string or `null`. The cursor is passed through untouched - only a cursor
 * the server handed out can be non-null.
 *
 * Both filters are validated against the *member* endpoint's parser
 * ({@link normalizeMeLogStatus} / {@link normalizeMeLogModel}), not the narrower
 * presentation caps the administrator log screen uses: a member must be able to search
 * for exactly what `/api/me/logs` accepts, including a model name longer than the
 * administrator filter's 128 characters.
 */
export function buildMeLogQuery(
  filters: MeLogFilterState,
  cursor: string | null = null,
  limit: number = ME_LOG_PAGE_SIZE,
): MyLogsQuery {
  const status = normalizeMeLogStatus(filters.status);
  const model = normalizeMeLogModel(filters.model);
  return {
    limit: Number.isFinite(limit) && limit > 0 ? Math.trunc(limit) : ME_LOG_PAGE_SIZE,
    cursor: typeof cursor === 'string' && cursor.length > 0 ? cursor : null,
    status: status.length > 0 ? Number.parseInt(status, 10) : null,
    model: model.length > 0 ? model : null,
  };
}

/** One line naming the device, from the user-agent the server recorded. */
export function sessionDeviceLabel(session: UserSessionPublic): string {
  const agent = typeof session.userAgent === 'string' ? session.userAgent.trim() : '';
  if (agent.length === 0) return 'Unknown device';
  return agent.length > 60 ? `${agent.slice(0, 59)}…` : agent;
}

/** True for the session this browser is holding (C-ME-API marks it). */
export function isCurrentSession(session: UserSessionPublic): boolean {
  return session.current === true;
}

/**
 * The current device first, then the most recently seen.
 *
 * The server already sorts, but the panel must not depend on that: the row the
 * member looks for first is always the one they are reading the page in.
 */
export function sortMySessions(sessions: readonly UserSessionPublic[]): UserSessionPublic[] {
  return [...sessions].sort((left, right) => {
    if (isCurrentSession(left) !== isCurrentSession(right)) return isCurrentSession(left) ? -1 : 1;
    return right.lastSeenAt.localeCompare(left.lastSeenAt);
  });
}

/** The name to show for a model: the display name when the catalog has one. */
export function modelDisplayName(model: MyModelPublic): string {
  const display = typeof model.displayName === 'string' ? model.displayName.trim() : '';
  return display.length > 0 ? display : model.modelId;
}

/** Stable alphabetical order by `modelId`, so a refresh never reshuffles the list. */
export function sortMyModels(models: readonly MyModelPublic[]): MyModelPublic[] {
  return [...models].sort((left, right) => left.modelId.localeCompare(right.modelId));
}

/**
 * The tier reminder shown next to the member's model list.
 *
 * The member does not choose a plan, so the line states what the plan *means*
 * instead of offering a control.
 */
export function meModelTierHint(tier: UserTier): string {
  return `Your plan is ${tierLabel(tier)}: ${tierSummary(tier)}`;
}

/** Badge copy for the plan: same label and tone the account table uses. */
export function meTierBadge(tier: UserTier): { label: string; tone: BadgeTone } {
  return { label: tierLabel(tier), tone: tierTone(tier) };
}
