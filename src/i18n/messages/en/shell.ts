/**
 * English copy of the console shell: rail, topbar, skip link, masks and footer.
 *
 * The twelve user-visible strings of the header are listed in the design (§5.8); they all
 * live here so a header string cannot be added without a key.
 */
export const shell = {
  'shell.skipToContent': 'Skip to content',
  'shell.nav.open': 'Open navigation',
  'shell.drawer.label': 'Console navigation',
  'shell.sections.label': 'Console sections',
  'shell.badge.adminOnly': 'Admin only',
  'shell.badge.admin': 'Admin',
  'shell.inbox.waiting': 'Items waiting for your review: {count}',
  'shell.role.admin': 'admin',
  'shell.role.member': 'member',
  'shell.session.checking': 'Checking your session',
  'shell.signIn': 'Sign in',
  'shell.signInOther': 'Sign in with another account',
  'shell.signOut': 'Sign out',
  'shell.signingOut': 'Signing out',
  'shell.signedOutToast': 'Signed out',
  'shell.theme.toLight': 'Light',
  'shell.theme.toDark': 'Dark',
  'shell.theme.toLightAria': 'Switch to light theme',
  'shell.theme.toDarkAria': 'Switch to dark theme',
  'shell.locale.toZh': '中文',
  'shell.locale.toEn': 'EN',
  'shell.locale.toZhAria': 'Switch to Chinese (中文)',
  'shell.locale.toEnAria': 'Switch to English (English)',
  'shell.product.definition': 'AI Routing and Co-Evolution Platform',
  /**
   * Accessible name of every brand lockup that is a link home. `BrandMark` itself still
   * answers "who is this"; the link answers "where does it go", which is why the two names
   * are different strings and not one reused.
   */
  'shell.brand.home': 'AragonRouter home',
  'shell.product.tagline': 'One gateway for models and memory',
  'shell.product.intro':
    'Route Anthropic and OpenAI-compatible requests through one self-hosted gateway. '
    + 'When agent memory is enabled for your model and account, later requests can use '
    + 'your saved notes and preferences.',
  'shell.rail.platform': 'Platform',
  'shell.rail.guestHint':
    'Sign in to open your pages. Sections appear here as soon as the console knows who you are.',
  'shell.rail.relayLabel': 'Relay',
  'shell.rail.relayPrefix': 'Client traffic is served from',
  'shell.rail.relaySuffix': '.',
  'shell.footer.note':
    'AragonRouter relays requests to your configured upstreams. Credentials are encrypted at '
    + 'rest and never returned by this console.',
  'shell.guestMask.title': 'Sign in to view this panel',
  'shell.guestMask.description':
    'The console shell is open to everyone, but panel data is scoped to an account. '
    + 'Sign in to load your own usage, request logs, available models and client keys; '
    + 'an administrator additionally sees the instance-wide screens.',
  'shell.guestMask.action': 'Sign in',
  'shell.guestMask.registerAction': 'Create an account',
  'shell.guestMask.footNote':
    'Browsing the shell is open to everyone. No panel data is requested until you sign in.',
  'shell.guestMask.openLoginPage': 'Open the full sign-in page',
  'shell.adminRequired.title': 'Administrator access required',
  'shell.adminRequired.description':
    'This page manages the whole instance, so it is limited to administrators. '
    + 'Your own credentials, usage, request logs, available models and account settings '
    + 'are open to your account: use My credentials, Overview, Logs, Models and Settings, '
    + 'or ask an administrator to promote this account.',
  'shell.adminRequired.selfServiceLabel': 'Open to your account',
} as const;
