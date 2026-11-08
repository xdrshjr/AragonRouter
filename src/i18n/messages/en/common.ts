/**
 * English copy of the design system and of the words every screen reuses.
 *
 * The values are byte-identical to the literals the console shipped before this round:
 * `tests/ui/**` asserts dozens of them against rendered markup, and "the English UI did
 * not change" is one of the acceptance criteria.
 */
export const common = {
  'common.state.loading': 'Loading',
  'common.state.working': 'Working',
  'common.state.never': 'never',
  'common.actions.cancel': 'Cancel',
  'common.actions.confirm': 'Confirm',
  'common.actions.copied': 'Copied',
  'common.a11y.notifications': 'Notifications',
  'common.a11y.dismissNotification': 'Dismiss notification',
  'common.a11y.closeDialog': 'Close dialog',
  'common.a11y.closePanel': 'Close panel',
  'common.a11y.copyToClipboard': 'Copy to clipboard',
  'common.a11y.copiedToClipboard': 'Copied to clipboard',
  'common.error.title': 'Something went wrong',
  'common.confirm.typePrefix': 'Type',
  'common.confirm.typeSuffix': 'to confirm.',
  'common.confirm.typeAria': 'Type {value} to confirm',
  'common.time.justNow': 'just now',
  'common.time.minutesAgo': '{count} min ago',
  'common.time.hoursAgo': '{count} h ago',
  'common.time.daysAgo': '{count} d ago',
} as const;
