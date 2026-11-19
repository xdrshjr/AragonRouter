import { buildSkillInstallCommand, normalizeDocOrigin, SKILL_TARGETS }
  from '@/shared/api-docs/install-command';
import type { AgentTarget, InstallShell } from '@/shared/api-docs/types';
import { createTranslator } from '@/i18n/translate';
import type { Locale } from '@/i18n/types';
import { INSTALL_TICKET_PATTERN } from './types';

export interface ConnectedCommandOptions {
  target: AgentTarget; shell: InstallShell; locale: Locale; origin: string;
  ticket: string; replaceCredentials?: boolean;
}

/** Render the established downloader with a ticket on stdin, never a long-lived key. */
export function buildConnectedInstallCommand(options: ConnectedCommandOptions): string {
  if (!INSTALL_TICKET_PATTERN.test(options.ticket)) throw new Error('Invalid installation ticket');
  const origin = normalizeDocOrigin(options.origin);
  const url = new URL(origin);
  if (url.protocol === 'http:' && !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)) {
    throw new Error('insecure_origin');
  }
  let command = buildSkillInstallCommand(options.target, options.shell, options.locale, origin);
  const flags = '--ticket-stdin --upgrade'
    + (options.replaceCredentials ? ' --replace-credentials' : '');
  if (options.shell === 'posix') command = command.replace('  node "$aragon_tmp/install.mjs"',
    `  printf '%s' '${options.ticket}' | node "$aragon_tmp/install.mjs"`);
  else command = command.replace('    & node $aragonScript',
    `    '${options.ticket}' | & node $aragonScript`)
    .replace('  if ($aragonExit -ne 0)',
      '  $global:LASTEXITCODE = $aragonExit\n  if ($aragonExit -ne 0)');
  return command.replace(`--lang '${options.locale}'`, `--lang '${options.locale}' ${flags}`);
}

/** Agent-facing instructions include the exact discovery path and a non-generating check. */
export function buildConnectedAgentPrompt(options: ConnectedCommandOptions): string {
  return createTranslator(options.locale).t('install.agentPrompt', {
    target: options.target, path: SKILL_TARGETS[options.target],
    command: buildConnectedInstallCommand(options),
  });
}
