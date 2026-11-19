import { createTranslator } from '@/i18n/translate';
import type { Locale } from '@/i18n/types';
import type { AgentTarget, InstallShell } from './types';

export const SKILL_TARGETS: Readonly<Record<AgentTarget, string>> = {
  codex: '.agents/skills/aragon-router-api',
  claude: '.claude/skills/aragon-router-api',
  cursor: '.cursor/skills/aragon-router-api',
  generic: '.aragon/skills/aragon-router-api',
};

/** Normalize an explicit origin; reject any shell or URL suffix payload. */
export function normalizeDocOrigin(value: string): string {
  let url: URL;
  try { url = new URL(value); } catch { throw new Error('Invalid gateway origin'); }
  if (!/^https?:\/\/[^/]+\/?$/.test(value) || /[\s\\?#]/.test(value)
    || url.username || url.password || url.pathname !== '/' || url.search || url.hash
    || !['http:', 'https:'].includes(url.protocol)) throw new Error('Invalid gateway origin');
  return url.origin;
}

function quotePosix(value: string): string {
  return "'" + value.replace(/'/g, "'\"'\"'") + "'";
}

function quotePowerShell(value: string): string {
  return "'" + value.replace(/'/g, "''") + "'";
}

/** Produce instructions for Agents with or without automatic Skill discovery. */
export function buildAgentInstallPrompt(locale: Locale, origin: string): string {
  return createTranslator(locale).t('docs.agentPrompt', {
    origin: normalizeDocOrigin(origin), lang: locale,
  });
}

/** Download a reviewable installer before invoking Node; retain its failure status. */
export function buildSkillInstallCommand(
  target: AgentTarget, shell: InstallShell, locale: Locale, origin: string,
): string {
  if (!Object.hasOwn(SKILL_TARGETS, target)) throw new Error('Invalid Agent target');
  if (locale !== 'en' && locale !== 'zh-CN') throw new Error('Invalid locale');
  const base = normalizeDocOrigin(origin);
  if (shell === 'posix') return renderPosix(target, locale, base);
  if (shell === 'powershell') return renderPowerShell(target, locale, base);
  throw new Error('Invalid install shell');
}

function renderPosix(target: AgentTarget, locale: Locale, base: string): string {
  return [
    '(',
    '  aragon_tmp=$(mktemp -d) || exit 1',
    '  trap \'rm -f -- "$aragon_tmp/install.mjs"; rmdir -- "$aragon_tmp"\' EXIT',
    '  aragon_status=$(curl --fail --show-error --silent --max-time 30',
    `    --write-out '%{http_code}' --output "$aragon_tmp/install.mjs"`,
    `    ${quotePosix(base + '/api-docs/install.mjs')}) || exit $?`,
    '  [ "$aragon_status" = "200" ] || exit 1',
    `  node "$aragon_tmp/install.mjs" --base-url ${quotePosix(base)}`,
    `    --target ${quotePosix(target)} --lang ${quotePosix(locale)}`,
    '  exit $?',
    ')',
  ].map((line, index) => [3, 4, 7].includes(index) ? line + ' \\' : line).join('\n');
}

function renderPowerShell(target: AgentTarget, locale: Locale, base: string): string {
  return [
    '& {',
    '  $aragonExit = 1',
    "  $aragonTmp = Join-Path ([IO.Path]::GetTempPath()) ([Guid]::NewGuid().ToString('N'))",
    '  $aragonScript = Join-Path $aragonTmp install.mjs',
    '  try {',
    '    New-Item -ItemType Directory -Path $aragonTmp -ErrorAction Stop | Out-Null',
    '    $aragonResponse = Invoke-WebRequest -UseBasicParsing -TimeoutSec 30 `',
    '      -MaximumRedirection 0 -ErrorAction Stop `',
    `      -Uri ${quotePowerShell(base + '/api-docs/install.mjs')}`
      + ' -OutFile $aragonScript -PassThru',
    "    if ($aragonResponse.StatusCode -ne 200) { throw 'Documentation HTTP status' }",
    `    & node $aragonScript --base-url ${quotePowerShell(base)} ` + '`',
    `      --target ${quotePowerShell(target)} --lang ${quotePowerShell(locale)}`,
    '    $aragonExit = $LASTEXITCODE',
    "  } catch { Write-Error -ErrorAction Continue $_; $aragonExit = 1 }",
    '  finally {',
    '    if (Test-Path -LiteralPath $aragonScript) {',
    '      Remove-Item -LiteralPath $aragonScript -ErrorAction Continue',
    '    }',
    '    if (Test-Path -LiteralPath $aragonTmp) {',
    '      [IO.Directory]::Delete($aragonTmp)',
    '    }',
    '  }',
    '  if ($aragonExit -ne 0) { throw "AragonRouter installer exited: $aragonExit" }',
    '}',
  ].join('\n');
}
