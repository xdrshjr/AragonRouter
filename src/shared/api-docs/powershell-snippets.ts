import { pathBindingOf, type DocExample } from './types';

function quotePowerShell(value: string): string { return "'" + value.replace(/'/g, "''") + "'"; }

/** PS 5.1 uses byte bodies because its default string-body encoding loses non-ASCII text. */
export function renderPowerShellPrelude(example: DocExample, origin: string | null): string[] {
  const rows = [
    '# Windows PowerShell 5.1+; no automatic generation retries.',
    '$ErrorActionPreference = "Stop"',
    `$origin = ${origin === null ? '$env:ARAGON_BASE_URL' : quotePowerShell(origin)}`,
    'if (-not $origin) { throw "Set ARAGON_BASE_URL" }',
    '$parsedOrigin = [Uri]$origin',
    'if ($parsedOrigin.Scheme -notin @("http", "https") -or',
    '    $parsedOrigin.GetLeftPart([UriPartial]::Authority) -cne $origin -or',
    '    $parsedOrigin.UserInfo) { throw "Expected a pure http(s) origin" }',
    'if (-not $env:ARAGON_API_KEY) { throw "Set ARAGON_API_KEY" }',
  ];
  const param = pathBindingOf(example);
  const binding = param?.binding;
  if (binding) rows.push(`$resourceId = $env:${binding}`,
    'if (-not $resourceId -or $resourceId -in @(".", "..")) { throw "Set resource id" }');
  rows.push(`$path = ${quotePowerShell(example.path)}` +
    (param ? `.Replace("{${param.name}}", [Uri]::EscapeDataString($resourceId))` : ''),
  '$url = $origin + $path', '$headers = @{ Authorization = "Bearer " + $env:ARAGON_API_KEY }');
  for (const [name, value] of Object.entries(example.headers ?? {})) {
    rows.push(`$headers[${quotePowerShell(name)}] = ${quotePowerShell(value)}`);
  }
  if (example.body) rows.push(`$json = ${quotePowerShell(JSON.stringify(example.body))}`,
    '$body = [Text.Encoding]::UTF8.GetBytes($json)');
  return rows;
}

/** Inspect status and MIME before parsing; IWR exposes both on Windows PowerShell 5.1. */
export function renderPowerShellSnippet(example: DocExample, origin: string | null): string {
  const rows = renderPowerShellPrelude(example, origin);
  rows.push('$parameters = @{', '  Uri = $url',
    `  Method = ${quotePowerShell(example.method)}`, '  Headers = $headers',
    '  UseBasicParsing = $true', '  MaximumRedirection = 0',
    '  TimeoutSec = 600', '  ErrorAction = "Stop"',
    ...(example.body ? ['  Body = $body',
      '  ContentType = "application/json; charset=utf-8"'] : []), '}');
  if (example.responseKind === 'binary') rows.push(...renderBinary(example));
  else {
    rows.push('$response = Invoke-WebRequest @parameters',
      `if ([int]$response.StatusCode -notin @(${example.successStatuses.join(',')})) {`,
      '  throw ("Unexpected HTTP " + $response.StatusCode)', '}');
    if (example.responseKind === 'empty') rows.push('Write-Output "HTTP 204"');
    else rows.push(...renderJsonResponse(example));
  }
  return rows.join('\n');
}

function renderJsonResponse(example: DocExample): string[] {
  const types = (example.responseContentTypes ?? []).map(quotePowerShell).join(',');
  return [
    '$mime = ([string]$response.Headers["Content-Type"]).Split(";")[0].Trim()',
    `if ($mime -notin @(${types})) { throw ("Unexpected Content-Type: " + $mime) }`,
    '$result = $response.Content | ConvertFrom-Json',
    '$result | ConvertTo-Json -Depth 30',
    ...(example.path.endsWith('/videos/generations')
      ? ['Write-Output ("Save ARAGON_JOB_ID: " + $result.data.job.id)',
        'Write-Output ("Status: " + $result.data.job.status)',
        '$result.data.job.error | ConvertTo-Json -Depth 5'] : []),
  ];
}

function renderBinary(example: DocExample): string[] {
  const name = example.path.endsWith('/speech') ? 'aragon-output.mp3' : 'aragon-asset.bin';
  const types = (example.responseContentTypes ?? []).map(quotePowerShell).join(',');
  return [
    `$target = Join-Path (Get-Location).Path ${quotePowerShell(name)}`,
    '$temporary = $target + "." + [Guid]::NewGuid().ToString("N") + ".partial"',
    'try {',
    '  $parameters.OutFile = $temporary', '  $parameters.PassThru = $true',
    '  $response = Invoke-WebRequest @parameters',
    `  if ([int]$response.StatusCode -notin @(${example.successStatuses.join(',')})) {`,
    '    throw ("Unexpected HTTP " + $response.StatusCode)', '  }',
    '  $mime = ([string]$response.Headers["Content-Type"]).Split(";")[0].Trim()',
    `  if ($mime -notin @(${types})) { throw ("Unexpected Content-Type: " + $mime) }`,
    '  Move-Item -LiteralPath $temporary -Destination $target -Force',
    '  Write-Output $target',
    '} finally {',
    '  if (Test-Path -LiteralPath $temporary) { Remove-Item -LiteralPath $temporary }', '}',
    '# Normal EOF cannot prove semantic audio completeness.',
  ];
}
