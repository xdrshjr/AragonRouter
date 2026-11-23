export const install = {
  'install.title': 'Install Agent Skill',
  'install.subtitle': 'Configure once. Let your agent call your gateway directly.',
  'install.eyebrow': 'YOUR PROJECT, CONNECTED',
  'install.configure': 'Set up your connection',
  'install.address': 'Gateway address',
  'install.addressHint': 'Open this page at an address your agent can reach.',
  'install.name': 'Connection name (optional)',
  'install.namePlaceholder': 'Agent Skill · {target}',
  'install.nameHint': 'Up to 64 characters. Used to identify this connection in My credentials.',
  'install.replace': 'Replace this project’s existing connection',
  'install.replaceHint': 'Only changes this target directory. Revoke the previous key separately.',
  'install.generate': 'Generate and copy for agent',
  'install.login': 'Sign in to generate instructions',
  'install.ticketPlaceholder': '<INSTALL_TICKET>',
  'install.trust': "Share only with an agent you trust. This account-linked command can claim " +
    "a connection for 10 minutes; no extra sign-in is required.",
  'install.scope': "Installs in the current project. Your agent’s global provider settings " +
    "stay under your control.",
  'install.requirements': "Node.js 22.5+ is required. Credentials are stored in a private, " +
    "Git-ignored project directory. Windows uses native account permissions.",
  'install.statusTitle': 'Connection status',
  'install.status.idle': 'Ready when you are',
  'install.status.issued': 'Waiting for your agent',
  'install.status.claimed': 'Writing your connection',
  'install.status.completed': 'Agent confirmed the connection',
  'install.status.expired': 'Installation expired',
  'install.status.revoked': 'Connection revoked',
  'install.status.unknown': 'Unable to confirm right now',
  'install.statusHint': "Confirmation is reported by your agent. This page does not monitor " +
    "local files.",
  'install.remaining': '{seconds}s remaining',
  'install.recheck': 'Check again',
  'install.cancel': 'Cancel installation',
  'install.revoke': 'Revoke this connection',
  'install.newProject': 'Install in another project',
  'install.regenerate': 'Generate new instructions',
  'install.confirmTitle': 'Cancel this installation?',
  'install.confirmBody': "This invalidates the pending command and its dedicated key. Other " +
    "connections remain available.",
  'install.revokeTitle': 'Revoke this connection?',
  'install.revokeBody': "The project using this dedicated key will lose access. Your other " +
    "keys remain available.",
  'install.history': 'Recent connections',
  'install.historyHint': "Your latest 20 connections, kept for 30 days. Older keys remain " +
    "manageable in My credentials.",
  'install.historyEmpty': 'Your connections will appear here.',
  'install.myKeys': 'Manage my credentials',
  'install.permissions': "Each connection uses your account permissions and shares your " +
    "account quota. A separate key makes revocation easier; it adds no extra quota.",
  'install.copyFailed': 'Copy failed. Retry or use manual copy.',
  'install.manual': 'Manual copy',
  'install.manualHint': "Copy this temporary command, then close this dialog. It contains a " +
    "short-lived installation ticket.",
  'install.error.invalidRequest': 'Check the connection name and installation options.',
  'install.error.insecureOrigin': 'Open this gateway over HTTPS to install credentials.',
  'install.error.originMismatch': 'Generate instructions again from the correct gateway address.',
  'install.error.expired': 'This ticket expired. Generate new instructions.',
  'install.error.unavailable': "This installation is unavailable. Check its status or generate " +
    "new instructions.",
  'install.error.limit': "Five installations are already pending. Cancel one or wait for it to " +
    "expire.",
  'install.error.failed': "The result is uncertain. Check recent connections before generating " +
    "another command.",
  'install.error.session': 'Sign in again to manage your connections.',
  'install.error.notFound': 'This installation is no longer available.',
  'install.agentLinkLead': 'Once your client is connected, your memories and genes follow you.',
  'install.agentLinkText': 'Open RSI Evolution',
  'install.agentPrompt': "Install the AragonRouter API Skill in the CURRENT project for " +
    "{target}. Download and read the installer before executing the command below. Do not " +
    "output tickets or credentials. The installer configures the gateway URL and a personal " +
    "API key automatically. After success, read {path}/SKILL.md and run node " +
    "{path}/scripts/aragon.mjs doctor. Report only the target directory, version, key prefix " +
    "and connection status. Do not run paid generation as an installation test. If terminal " +
    "execution is unavailable, report that limitation instead of claiming a successful " +
    "connection.\n\n{command}",
} as const;
