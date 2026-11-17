/**
 * Copy of the overview page's pool-alert banner. The visible text of each link is a prefix of
 * its accessible name (WCAG 2.5.3, label in name), so a voice-control user who says what they
 * see reaches the link.
 */
export const overview = {
  'overview.poolAlert.region': 'Key pool alerts',
  'overview.poolAlert.low': 'Pool low',
  'overview.poolAlert.depleted': 'Pool depleted',
  'overview.poolAlert.lowDetail': '{name} has {usable} of {enabled} enabled keys usable.',
  'overview.poolAlert.depletedDetail': '{name} has no usable key left.',
  'overview.poolAlert.upstreamName': '{name} ({capability})',
  'overview.poolAlert.manageKeys': 'Manage keys',
  'overview.poolAlert.openKeys': 'Manage keys of {name}',
  'overview.poolAlert.manageUpstream': 'Manage upstream',
  'overview.poolAlert.openUpstream': 'Manage upstream {name} on the capabilities page',
} as const;
