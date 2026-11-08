import type {
  CredentialBulkAction,
  CredentialEvent,
  CredentialEventKind,
  CredentialFailureBreakdown,
  CredentialRestoreFailureReason,
  CredentialSortKey,
  CredentialStatusFilter,
  KeyStrategy,
  PoolLevel,
  UsageWindow,
} from '@/components/console/types';
import { UNDO_DELETE_MS } from '@/components/console/types';
import type { QueueMode, QueueSummary } from '@/components/console/credential-test-queue';

/**
 * Every sentence of the key-pool console, in one place.
 *
 * Panels import wording from here instead of writing it inline, so the tests can pin the
 * promises that matter (a warning that a provider will stop serving, the plaintext rule)
 * without rendering a page. No sentence ever contains key material.
 */

export const POOL_PAGE_TITLE = 'Provider keys';

export const POOL_INTRO =
  'Keys are sealed with AES-256-GCM before they touch the database. Only a masked form is ever ' +
  'shown here, and a key cannot be read back after it is saved.';

export const COOLDOWN_NOTE =
  'Keys that fail are tried last, never removed. A single success clears the penalty.';

export const STRATEGY_LABELS: Readonly<Record<KeyStrategy, string>> = {
  'round-robin': 'Round-robin',
  failover: 'Failover (priority order)',
  random: 'Random',
};

export const STRATEGY_DESCRIPTIONS: Readonly<Record<KeyStrategy, string>> = {
  'round-robin': 'Spreads requests evenly across healthy keys.',
  failover: 'Always uses the first healthy key by priority; the rest are backups.',
  random: 'Picks a healthy key at random.',
};

export const MAX_ATTEMPTS_HINT =
  'How many different keys one request may try before it fails. A model route adds its own ' +
  'attempts on top, and the gateway caps the total per request.';

export const FILTER_LABELS: Readonly<Record<CredentialStatusFilter, string>> = {
  all: 'All',
  enabled: 'Enabled',
  disabled: 'Disabled',
  healthy: 'Available',
  problem: 'Problems',
  failed: 'Failed tests',
  cooling: 'Cooling down',
  attention: 'Needs attention',
  expiring: 'Expiring soon',
  expired: 'Expired',
};

/** Title of the badge a row shows when the gateway refused its last write. */
export const NOT_SAVED_BADGE = 'Not saved';
export const NOT_SAVED_HINT =
  'The gateway did not accept this change. The row now shows what the server has.';

/** Tooltip of the toolbar's one-click cleanup button. */
export const DELETE_FAILED_HINT =
  'Deletes every key whose last test failed: invalid, out of credit, or a probe error. ' +
  'Rate-limited keys are never included — they recover on their own.';

/** Prefix of that button; the count follows in brackets. */
export const DELETE_FAILED_LABEL = 'Delete failed';

/** Tooltip of a plain delete: it is sent at once, and the undo window opens with it. */
export const DELETE_NOW_HINT =
  'Deletes immediately. The keys stay recoverable for 24 hours, and the Undo button stays ' +
  'for 8 seconds.';

/** Said when the cleanup found nothing to delete this time. */
export const NO_FAILED_KEYS = 'No failed keys in this view';

/** One line of the cleanup dialog, from the breakdown the id walk returned. */
export function describeFailedBreakdown(b: CredentialFailureBreakdown): string {
  const parts: string[] = [];
  if (b.invalid > 0) parts.push(`${b.invalid} dead`);
  if (b.exhausted > 0) parts.push(`${b.exhausted} out of credit`);
  if (b.error > 0) parts.push(`${b.error} with errors`);
  return parts.length > 0 ? parts.join(' · ') : 'no failed keys';
}

/** How many keys of a run had no verdict at all (our own probe request failed). */
export function describeCouldNotTest(count: number): string {
  return `${countKeys(count)} could not be tested and are left alone.`;
}

export const EMPTY_POOL_TITLE = 'No keys yet';
export const EMPTY_POOL_DESCRIPTION =
  'Add a key, or import a .txt file with one key per line. Until then this provider cannot ' +
  'serve requests.';

export const NO_MATCH_TITLE = 'No keys match your filters';
export const NO_MATCH_DESCRIPTION = 'Try a different search term or clear the filters.';

export const LOAD_FAILURE_TITLE = 'The key list is unavailable';
export const PROVIDER_MISSING_TITLE = 'Provider not found';
export const PROVIDER_MISSING_DESCRIPTION =
  'It may have been deleted. Go back to the provider list and pick another one.';

export const IMPORT_HINT =
  'One key per line. Blank lines and lines starting with # are ignored.';
export const IMPORT_PRIVACY_NOTE =
  'The text stays in this tab and is cleared when the dialog closes. It is sent to the ' +
  'gateway over this page’s own connection and never stored in the browser.';

export const LAST_KEY_WARNING = 'This provider will stop serving requests until a key is added.';

export const ADD_PROVIDER_KEY_HINT =
  'Optional. Add more keys or import a .txt on the provider’s Keys page.';

export const MAKE_PRIMARY_HINT = 'Move this key to the front of the failover order.';

/** Phrase for the number of keys, with the right plural. */
export function countKeys(count: number): string {
  return `${count} ${count === 1 ? 'key' : 'keys'}`;
}

export function describeShowing(loaded: number, total: number | null, hasMore: boolean): string {
  if (total !== null) return `Showing ${loaded} of ${total}`;
  return hasMore ? `Showing ${loaded}, more available` : `Showing ${loaded}`;
}

export function describeSelectedLoaded(loaded: number): string {
  return loaded === 1 ? 'The loaded key is selected.' : `All ${loaded} loaded keys are selected.`;
}

export const BULK_ACTION_LABELS: Readonly<Record<CredentialBulkAction, string>> = {
  enable: 'Enable',
  disable: 'Disable',
  delete: 'Delete',
  'reset-health': 'Reset health',
  'set-expiry': 'Set expiry',
  'clear-expiry': 'Clear expiry',
};

export function describeBulkDone(action: CredentialBulkAction, affected: number): string {
  const subject = countKeys(affected);
  switch (action) {
    case 'enable':
      return `${subject} enabled`;
    case 'disable':
      return `${subject} disabled`;
    case 'delete':
      return `${subject} deleted`;
    case 'set-expiry':
      return `Expiry set for ${subject}`;
    case 'clear-expiry':
      return `Expiry cleared for ${subject}`;
    default:
      return `Health reset for ${subject}`;
  }
}

export const NOTHING_DELETED_TITLE = 'Nothing was deleted';

/** A delete that removed nothing: the keys were already gone (or someone beat us to it). */
export function describeNothingDeleted(): string {
  return 'Nothing was deleted — the keys had already gone. Reloading the list.';
}

/** How many requested keys were not in the pool any more. */
export function describeMissing(missing: number): string {
  return `${countKeys(missing)} had already gone.`;
}

/** Toast headline of a delete that worked, with the undo window it opens. */
export function describeDeletedWithUndo(affected: number): string {
  return `${countKeys(affected)} deleted · Undo within ${UNDO_DELETE_MS / 1000} s`;
}

/** Toast headline of a successful undo. */
export function describeRestored(restored: number): string {
  return `${countKeys(restored)} restored`;
}

/** Why one key could not come back from the recycle bin. */
export function describeRestoreFailure(reason: CredentialRestoreFailureReason): string {
  switch (reason) {
    case 'expired':
      return 'The undo window (24 h) has passed.';
    case 'already_present':
      return 'That key is already back in the pool.';
    case 'pool_full':
      return 'The pool is full, so the key was not restored.';
    case 'corrupt':
      return 'The stored copy of that key is unreadable.';
    default:
      return 'That key is no longer in the trash.';
  }
}

export function describeBulkDelete(count: number): string {
  return (
    `${countKeys(count)} will be removed from this pool. Request logs that already used them ` +
    'keep their history and show the key as deleted.'
  );
}

export function describeDeleteOne(label: string): string {
  return (
    `${label} will be removed from this pool. Request logs that already used it keep their ` +
    'history and show the key as deleted.'
  );
}

/**
 * Rough wall-clock estimate for a one-by-one run.
 *
 * Each key now costs two legs: `GET /v1/models` (5 s) plus one 1-token real call inside a
 * 15 s budget, so 20 s is the honest worst case per key. The console must not promise less
 * than the gateway can take (`spec.md` §4 row 17) - the number is also what the
 * confirmation dialog shows.
 */
export const PROBE_SECONDS_PER_KEY = 20;

export function estimateSequentialMinutes(count: number): number {
  return Math.max(1, Math.ceil((count * PROBE_SECONDS_PER_KEY) / 60));
}

export function describeSequentialWarning(count: number): string {
  const minutes = estimateSequentialMinutes(count);
  return (
    `Testing ${count} keys one by one can take up to about ${minutes} ` +
    `${minutes === 1 ? 'minute' : 'minutes'}. Continue, or test them all at once?`
  );
}

export const TEST_MODE_LABELS: Readonly<Record<QueueMode, string>> = {
  sequential: 'One by one',
  parallel: 'All at once',
};

export const TEST_MODE_HINTS: Readonly<Record<QueueMode, string>> = {
  sequential: 'One request at a time. Gentle on the provider.',
  parallel: 'Several requests at once. Faster, but a burst may trip rate limits.',
};

export const NO_ENABLED_TO_TEST = 'There are no enabled keys to test in this view.';

/* ------------------------------------------------------- two-leg probe copy --- */

/** The one sentence that makes a real-call failure actionable. */
export const NO_CREDIT_TOAST_TITLE = 'Key has no credit left';

export const CREDIT_UNVERIFIED_BADGE = 'Credit unverified';

export const CREDIT_UNVERIFIED_HINT =
  'The key was not verified with a real call, so its credit is unknown.';

/** `Finished: 8 ok · 4 failed (4 out of credit) · 1 inconclusive`. */
export function describeBatchOutcome(summary: QueueSummary): string {
  const credit = summary.noCredit > 0 ? ` (${summary.noCredit} out of credit)` : '';
  return (
    `Finished: ${summary.ok} ok · ${summary.failed} failed${credit}` +
    ` · ${summary.inconclusive} inconclusive`
  );
}

export const SESSION_STOPPED_NOTE = 'Stopped: your session expired. Sign in again to continue.';

/* ---------------------------------------------------------------- operations --- */

export const SORT_LABELS: Readonly<Record<CredentialSortKey, string>> = {
  priority: 'Priority',
  label: 'Label',
  health: 'Status',
  lastUsed: 'Last used',
  lastChecked: 'Last checked',
  latency: 'Latency',
  failures: 'Failures',
  expires: 'Expires',
  created: 'Created',
};

export const EVENT_KIND_LABELS: Readonly<Record<CredentialEventKind, string>> = {
  created: 'Key added',
  imported: 'Keys imported',
  updated: 'Details changed',
  key_replaced: 'Key replaced',
  enabled: 'Enabled',
  disabled: 'Disabled',
  deleted: 'Deleted',
  health_changed: 'Status changed',
  reset_health: 'Health reset',
  made_primary: 'Moved to the front',
  auto_disabled: 'Disabled automatically',
  restored: 'Restored after a delete',
  alert_sent: 'Alert sent',
  alert_failed: 'Alert not delivered',
};

/** `admin:3f2a…` -> `an administrator`, `system:patrol` -> `the patrol`. */
export function describeActor(actor: string): string {
  if (actor.startsWith('admin:')) return 'an administrator';
  switch (actor) {
    case 'system:patrol':
      return 'the patrol';
    case 'system:traffic':
      return 'live traffic';
    case 'system:probe':
      return 'a key test';
    case 'system:import':
      return 'an import';
    case 'system:alerts':
      return 'the alerting';
    default:
      return 'the gateway';
  }
}

/** `Status changed: Healthy → Invalid (401)` style headline of one timeline entry. */
export function describeEvent(event: CredentialEvent): string {
  const title = EVENT_KIND_LABELS[event.kind];
  if (event.kind !== 'health_changed' || event.toHealth === null) return title;
  const from = event.fromHealth === null ? 'Untested' : HEALTH_WORDS[event.fromHealth];
  const status = event.status === null ? '' : ` (${event.status})`;
  return `${title}: ${from} → ${HEALTH_WORDS[event.toHealth]}${status}`;
}

const HEALTH_WORDS: Readonly<Record<string, string>> = {
  unknown: 'Untested',
  ok: 'Healthy',
  rate_limited: 'Rate limited',
  invalid: 'Invalid',
  exhausted: 'Quota exhausted',
  error: 'Error',
};

export const TIMELINE_EMPTY = 'Nothing has happened to this key yet.';
export const TIMELINE_NOTE =
  'Status changes and edits are listed here. Every request is not: see the Usage tab for traffic.';

export const USAGE_WINDOW_LABELS: Readonly<Record<UsageWindow, string>> = {
  '1h': 'Last hour',
  '24h': 'Last 24 hours',
  '7d': 'Last 7 days',
};

export const USAGE_NOTE =
  'Each request counts for the key that finally served it (or failed last). Requests that ' +
  'never reached a key, and requests of deleted keys, are not counted.';

export const NOTE_HINT = 'A reminder for your team. Never put the key itself here.';
export const RPM_HINT =
  'Soft cap per minute, counted by this server process only. A key at its cap is tried after ' +
  'the others; it is never skipped, and the provider’s own limits still apply.';
export const EXPIRY_HINT =
  'After this day (UTC) the key is not used. Moving the date out brings it back.';

export const POOL_LEVEL_LABELS: Readonly<Record<Exclude<PoolLevel, 'ok' | 'empty'>, string>> = {
  low: 'Pool low',
  depleted: 'Pool depleted',
};

/** Sentence under the alert banner: `OpenAI main has 1 of 8 keys usable.` */
export function describePoolAlert(alert: {
  name: string;
  level: 'low' | 'depleted';
  usable: number;
  enabled: number;
}): string {
  if (alert.level === 'depleted') return `${alert.name} has no usable key left.`;
  return `${alert.name} has ${alert.usable} of ${alert.enabled} enabled keys usable.`;
}

export const SHORTCUT_ITEMS: ReadonlyArray<{ keys: string; action: string }> = [
  { keys: '/', action: 'Focus the search box' },
  { keys: 'Esc', action: 'Clear the selection' },
  { keys: '?', action: 'Show this list' },
  { keys: 'Shift + click', action: 'Select a range of rows' },
];

export const SHORTCUTS_OFF_LABEL = 'Turn off keyboard shortcuts';
export const SHORTCUTS_ON_LABEL = 'Turn on keyboard shortcuts';

/** Message after a filter-wide action found a different number of keys than confirmed. */
export function describeScopeChanged(actual: number | null): string {
  if (actual === null) return 'The list changed — review the keys and try again.';
  return `The list changed — ${countKeys(actual)} match now. Review the selection and try again.`;
}

export function deleteConfirmPhrase(count: number): string {
  return `DELETE ${count}`;
}

export const UNDO_LABEL = 'Undo';
/** Toast headline of the undo itself. */
export const UNDO_FAILED_TITLE = 'The keys could not be restored';

export const IMPORT_FORMAT_LABELS = {
  keys: 'One key per line',
  'key-label': 'Key and label',
} as const;

export const IMPORT_FORMAT_HINTS = {
  keys: 'sk-…',
  'key-label': 'sk-…,Label  (comma or Tab between the key and its label)',
} as const;

export const IMPORT_ENCODING_HINT =
  'That file does not look like UTF-8 text. Save it as UTF-8 and choose it again.';

export function describeDuplicate(line: number, existingLabel: string): string {
  const label = existingLabel.length > 0 ? `‘${existingLabel}’` : 'another key';
  return `Line ${line} is already in the pool as ${label}`;
}

/** `ceil(enabled / 10) x interval`, in words: `45 min`, `5 h`, `3 days`. */
export function formatSweepDuration(minutes: number): string {
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.ceil(minutes / 60);
  if (hours <= 96) return `${hours} h`;
  return `${Math.ceil(hours / 24)} days`;
}

export function describePatrolCoverage(enabledKeys: number, intervalMin: number): string {
  const rounds = Math.max(1, Math.ceil(enabledKeys / 10));
  const sweep = formatSweepDuration(rounds * intervalMin);
  return `Checks up to 10 keys every ${intervalMin} min — full sweep ≈ ${sweep}`;
}

export const PATROL_COST_WARNING =
  'Each round checks up to 10 of your keys with the provider: a GET /v1/models plus one ' +
  '1-token real call per key (up to 3 requests when the first model is refused). ' +
  'It stays off until you switch it on.';

export const PATROL_AUTO_DISABLE_HINT =
  'Switch a key off after this many checks in a row find it invalid (401/403). 0 never does. ' +
  'Rate limits, quota and errors never count.';
