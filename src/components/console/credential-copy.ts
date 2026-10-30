import type {
  CredentialBulkAction,
  CredentialStatusFilter,
  KeyStrategy,
} from '@/components/console/types';
import type { QueueMode } from '@/components/console/credential-test-queue';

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
  cooling: 'Cooling down',
  attention: 'Needs attention',
};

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
    default:
      return `Health reset for ${subject}`;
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

/** Rough wall-clock estimate for a one-by-one run (each probe has a 5 s budget). */
export function estimateSequentialMinutes(count: number): number {
  return Math.max(1, Math.ceil((count * 5) / 60));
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

export const SESSION_STOPPED_NOTE = 'Stopped: your session expired. Sign in again to continue.';
