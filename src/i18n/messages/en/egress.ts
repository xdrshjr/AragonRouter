/**
 * Copy of the egress-binding dialog, shared by the text providers page and the capability
 * upstream drawer. The English values are byte-identical to the literals it shipped with.
 */
export const egress = {
  'egress.title': 'Egress of {name}',
  'egress.description': "Which network position this provider's calls leave from.",
  'egress.save': 'Save binding',
  'egress.saving': 'Saving',
  'egress.loading': 'Reading the binding',
  'egress.error.save': 'The egress binding could not be saved.',
  'egress.error.load': 'The egress binding could not be read.',
  'egress.mode.label': 'Mode',
  'egress.mode.direct': 'Direct (server IP)',
  'egress.mode.airport': 'Airport pool',
  'egress.mode.directHint':
    'Requests leave from the server IP, exactly as before this feature existed.',
  'egress.mode.airportHint': 'Requests leave through a healthy node of the airports below.',
  'egress.directNote':
    'The provider keeps leaving from the server IP; no airport is used and no node is dialled.',
  'egress.pinned': 'Pinned node: {name}. A pin wins over the pool while it stays healthy.',
  'egress.pinnedMissing': 'a node that no longer exists',
  'egress.strategy.label': 'Strategy',
  'egress.strategy.failover': 'Failover',
  'egress.strategy.roundRobin': 'Round robin',
  'egress.strategy.random': 'Random',
  'egress.strategy.failoverHint':
    'Airports in order: the first usable node is tried first, the next one on failure.',
  'egress.strategy.roundRobinHint':
    'Rotates a cursor so every healthy node of every airport takes its turn.',
  'egress.strategy.randomHint': 'Picks a healthy node at random for each upstream call.',
  'egress.fallback.label': 'Allow direct fallback',
  'egress.fallback.warning':
    'Off keeps your providers off the server IP; when every node is down requests fail with 503.',
  'egress.airports.heading': 'Airports (order = failover priority)',
  'egress.airports.empty': 'There is no airport yet. Add one on the Airports page first.',
  'egress.airports.bind': 'Bind {name}',
  'egress.airports.moveUp': 'Move {name} up',
  'egress.airports.moveDown': 'Move {name} down',
  'egress.airports.up': 'Up',
  'egress.airports.down': 'Down',
  'egress.airports.summaryNoNodes': 'no nodes yet',
  'egress.airports.summaryHealthy': '{healthy}/{total} healthy',
} as const;
