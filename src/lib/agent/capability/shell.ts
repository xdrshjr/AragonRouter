import { normalizeToolName } from '@/lib/agent/capability/executors';

/** The command language the card's "call from" line is written for. */
export type ShellFlavor = 'posix' | 'powershell';

const POWERSHELL_TERMS: readonly string[] = ['powershell', 'pwsh'];
const POSIX_TERMS: readonly string[] = ['bash', 'terminal', 'shell', 'zsh'];

function isPowerShell(name: string): boolean {
  return POWERSHELL_TERMS.some((term) => name.includes(term));
}

function isPosixShell(name: string): boolean {
  if (isPowerShell(name)) return false;
  return POSIX_TERMS.some((term) => name.includes(term)) || name.split('_').includes('sh');
}

/**
 * Which shell the Agent will type into. PowerShell only when it is the only shell on offer: Claude
 * Code on Windows exposes Bash next to PowerShell, and `curl` works there, whereas in a bare
 * PowerShell `curl` is an alias of `Invoke-WebRequest` and the card's flags fail (spec CA2 D-CA2-7).
 */
export function shellFlavorOf(toolNames: readonly string[]): ShellFlavor {
  const names = toolNames.map(normalizeToolName);
  if (names.some(isPosixShell)) return 'posix';
  return names.some(isPowerShell) ? 'powershell' : 'posix';
}
