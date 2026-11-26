import { pathBindingOf, type DocExample, type SnippetLanguage } from './types';
import { renderPowerShellSnippet } from './powershell-snippets';
import { renderStreamingSnippet } from './streaming-snippets';
import { renderWorkflowSnippet } from './workflow-snippets';

export const SNIPPET_LANGUAGES: readonly SnippetLanguage[] =
  ['curl', 'powershell', 'python', 'node'];

const NODE_REQUEST = 'await fetch';
const ORIGIN = /^https?:\/\/(?:[A-Za-z0-9.-]+|\[[0-9A-Fa-f:.]+\])(?::\d{1,5})?$/;
const PATHS = new Set([
  '/api/v1/models', '/api/v1/plan', '/api/v1/chat/completions', '/api/v1/messages',
  '/api/v1/agent',
  '/api/v1/capabilities', '/api/v1/capabilities/{id}/guide', '/api/v1/media/images/generations',
  '/api/v1/media/videos/generations', '/api/v1/media/audio/speech',
  '/api/v1/media/search/images', '/api/v1/media/search/videos',
  '/api/v1/media/search/sounds', '/api/v1/media/jobs/{id}',
  '/api/v1/media/jobs/{id}/cancel', '/api/v1/media/assets/{id}', '/api/v1/media/ingest',
  // Platform skill library (README §20): the discovery index, one full document, and the
  // verdict a client may report about a delivered card (README §20.12).
  '/api/v1/skills', '/api/v1/skills/{slug}', '/api/v1/skills/{slug}/feedback',
  // Graph workflows (README §21.5): the client's fast path - what may I use, where am I,
  // "this step is done", and an explicit give-up.
  '/api/v1/graphs', '/api/v1/graphs/runs/{runId}', '/api/v1/graphs/runs/{runId}/events',
  '/api/v1/graphs/runs/{runId}/abandon',
]);
const HEADERS = new Set(['anthropic-version', 'Accept', 'Content-Type', 'Range', 'If-None-Match']);

/** Refuse userinfo, subpaths and executable characters before generating any code. */
export function validateDocOrigin(value: string): string {
  if (!ORIGIN.test(value)) throw new Error('Expected a pure http(s) gateway origin');
  const url = new URL(value);
  if (url.origin !== value || url.username || url.password) {
    throw new Error('Expected a normalized gateway origin');
  }
  return value;
}

function validateExample(example: DocExample): void {
  if (!PATHS.has(example.path)) throw new Error('Unregistered documentation path');
  if (!['GET', 'POST', 'DELETE'].includes(example.method)) throw new Error('Invalid method');
  // `[A-Za-z]`, not `[a-z]`: the graph surface names its placeholder `{runId}`, and a
  // lower-case-only pattern would report "path parameters do not match" for a correct entry.
  const names = [...example.path.matchAll(/\{([A-Za-z]+)\}/g)].map((match) => match[1]).sort();
  if (JSON.stringify(names) !== JSON.stringify(Object.keys(example.pathParameters ?? {}).sort())) {
    throw new Error('Path parameters do not match the documented path');
  }
  for (const binding of Object.values(example.pathParameters ?? {})) {
    if (!['ARAGON_JOB_ID', 'ARAGON_ASSET_ID', 'ARAGON_CAPABILITY_ID',
      'ARAGON_SKILL_SLUG', 'ARAGON_RUN_ID'].includes(binding)) {
      throw new Error('Invalid path environment binding');
    }
  }
  for (const [header, value] of Object.entries(example.headers ?? {})) {
    if (!HEADERS.has(header) || /[\r\n]/.test(value)) throw new Error('Invalid example header');
  }
}

/** Four-language source text only. This function never sends a network request. */
export function buildDocSnippet(
  example: DocExample, language: SnippetLanguage, origin: string | null = null,
): string {
  validateExample(example);
  if (origin !== null) validateDocOrigin(origin);
  if (example.workflowKind === 'video-poll') return renderWorkflowSnippet(language, origin);
  if (example.responseKind === 'sse') return renderStreamingSnippet(example, language, origin);
  if (language === 'powershell') return renderPowerShellSnippet(example, origin);
  if (language === 'node') return renderNodeSnippet(example, origin);
  if (language === 'python') return renderPythonSnippet(example, origin);
  return renderCurlSnippet(example, origin);
}

function renderNodePrelude(example: DocExample, origin: string | null): string[] {
  const rows = [
    '// Node.js >=22.5; save as an .mjs file. No automatic generation retries.',
    `const origin = ${origin === null ? 'process.env.ARAGON_BASE_URL' : JSON.stringify(origin)};`,
    'if (!origin) throw new Error("Set ARAGON_BASE_URL");',
    'const parsedOrigin = new URL(origin);',
    'if (!["http:","https:"].includes(parsedOrigin.protocol) ||',
    '    parsedOrigin.origin !== origin || parsedOrigin.username || parsedOrigin.password)',
    '  throw new Error("Expected a pure http(s) origin");',
    'const key = process.env.ARAGON_API_KEY;',
    'if (!key) throw new Error("Set ARAGON_API_KEY");',
  ];
  const param = pathBindingOf(example);
  const binding = param?.binding;
  if (binding) rows.push(`const resourceId = process.env.${binding};`,
    `if (!resourceId || resourceId === "." || resourceId === "..")`,
    `  throw new Error("Set ${binding} to the resource id");`);
  rows.push(`const path = ${JSON.stringify(example.path)}` +
    (param ? `.replace("{${param.name}}", encodeURIComponent(resourceId));` : ';'),
  'const url = new URL(path, origin);',
  `const headers = ${JSON.stringify(example.headers ?? {})};`,
  'headers.Authorization = "Bearer " + key;');
  if (example.body) rows.push('headers["Content-Type"] = "application/json; charset=utf-8";');
  return rows;
}

function renderNodeSnippet(example: DocExample, origin: string | null): string {
  const rows = renderNodePrelude(example, origin);
  rows.push(`const response = ${NODE_REQUEST}(url, {`,
    `  method: ${JSON.stringify(example.method)}, headers, redirect: "error",`,
    '  signal: AbortSignal.timeout(600000),',
    ...(example.body ? [`  body: JSON.stringify(${JSON.stringify(example.body)}),`] : []),
    '});',
    `if (!${JSON.stringify(example.successStatuses)}.includes(response.status))`,
    '  throw new Error("HTTP " + response.status + ": " + await response.text());');
  if (example.responseKind === 'empty') rows.push('console.log("HTTP 204");');
  else {
    rows.push('const mime = (response.headers.get("content-type") || "").split(";")[0].trim();',
      `if (!${JSON.stringify(example.responseContentTypes ?? [])}.includes(mime))`,
      '  throw new Error("Unexpected Content-Type: " + mime);');
    if (example.responseKind === 'binary') rows.push(...renderNodeBinary(example));
    else rows.push('const result = await response.json();', ...renderNodeResult(example));
  }
  return rows.join('\n');
}

function renderNodeResult(example: DocExample): string[] {
  if (example.path === '/api/v1/chat/completions') {
    return ['console.log(result.choices[0].message.content);'];
  }
  if (example.path === '/api/v1/messages') {
    return ['console.log(result.content.filter(block => block.type === "text")',
      '  .map(block => block.text).join(""));'];
  }
  return ['console.log(JSON.stringify(result, null, 2));',
    ...(example.path.endsWith('/videos/generations')
      ? ['console.log("Save ARAGON_JOB_ID:", result.data.job.id,',
        '  "status:", result.data.job.status, "error:", result.data.job.error);'] : [])];
}

function renderNodeBinary(example: DocExample): string[] {
  const target = example.path.endsWith('/speech') ? 'aragon-output.mp3' : 'aragon-asset.bin';
  return [
    'const { open, rename, unlink } = await import("node:fs/promises");',
    'const { randomUUID } = await import("node:crypto");',
    `const target = ${JSON.stringify(target)};`,
    'const temporary = target + "." + randomUUID() + ".partial";',
    'const file = await open(temporary, "wx");',
    'try {',
    '  if (!response.body) throw new Error("Missing response body");',
    '  for await (const chunk of response.body) await file.writeFile(chunk);',
    '  await file.close();',
    '  await rename(temporary, target);',
    '  console.log(target);',
    '} catch (error) {',
    '  await file.close();',
    '  await unlink(temporary);',
    '  throw new Error("Incomplete output; existing target preserved", { cause: error });',
    '}',
    '// Normal EOF does not prove semantic audio completeness.',
  ];
}

function renderPythonSnippet(example: DocExample, origin: string | null): string {
  const param = pathBindingOf(example);
  const binding = param?.binding;
  const rows = [
    '# Python 3; install requests separately. No automatic generation retries.',
    'import json, os, tempfile', 'from pathlib import Path',
    'from urllib.parse import urlsplit, quote', 'import requests',
    `origin = ${origin === null ? 'os.environ.get("ARAGON_BASE_URL")' : JSON.stringify(origin)}`,
    'if not origin: raise RuntimeError("Set ARAGON_BASE_URL")',
    'parsed = urlsplit(origin)',
    'if (parsed.scheme not in ("http", "https") or not parsed.netloc or',
    '        parsed.username or parsed.password or parsed.path or ' +
      'parsed.query or parsed.fragment):',
    '    raise RuntimeError("Expected a pure http(s) origin")',
    'key = os.environ.get("ARAGON_API_KEY")',
    'if not key: raise RuntimeError("Set ARAGON_API_KEY")',
    ...(binding ? [`resource_id = os.environ.get(${JSON.stringify(binding)})`,
      'if not resource_id or resource_id in (".", ".."): ' +
        'raise RuntimeError("Set resource id")'] : []),
    `path = ${JSON.stringify(example.path)}` +
      (param ? `.replace("{${param.name}}", quote(resource_id, safe=""))` : ''),
    `headers = json.loads(${JSON.stringify(JSON.stringify(example.headers ?? {}))})`,
    'headers["Authorization"] = "Bearer " + key',
    ...(example.body ? [
      'headers["Content-Type"] = "application/json; charset=utf-8"',
      `payload = json.loads(${JSON.stringify(JSON.stringify(example.body))})`] : []),
    `with requests.request(${JSON.stringify(example.method)}, origin + path,`,
    '        headers=headers, timeout=600, allow_redirects=False, stream=True' +
      (example.body ? ', json=payload' : '') + ') as response:',
    `    if response.status_code not in ${JSON.stringify(example.successStatuses)}:`,
    '        raise RuntimeError("HTTP %s: %s" % (response.status_code, response.text))',
  ];
  if (example.responseKind === 'empty') rows.push('    print("HTTP 204")');
  else rows.push(
    '    mime = response.headers.get("Content-Type", "").split(";")[0].strip()',
    `    if mime not in ${JSON.stringify(example.responseContentTypes ?? [])}:`,
    '        raise RuntimeError("Unexpected Content-Type: " + mime)',
    ...(example.responseKind === 'binary' ? renderPythonBinary(example)
      : ['    result = response.json()',
        '    print(json.dumps(result, ensure_ascii=False, indent=2))']),
  );
  return rows.join('\n');
}

function renderPythonBinary(example: DocExample): string[] {
  const target = example.path.endsWith('/speech') ? 'aragon-output.mp3' : 'aragon-asset.bin';
  return [
    `    target = Path(${JSON.stringify(target)})`,
    '    fd, name = tempfile.mkstemp(prefix=".aragon-", dir=target.parent)',
    '    temporary = Path(name)', '    try:',
    '        with os.fdopen(fd, "wb") as output:',
    '            for chunk in response.iter_content(65536): output.write(chunk)',
    '        temporary.replace(target)', '        print(target)',
    '    except BaseException:', '        temporary.unlink(missing_ok=True)', '        raise',
    '    # Normal EOF cannot prove semantic audio completeness.',
  ];
}

function shellQuote(value: string): string { return "'" + value.replace(/'/g, "'\\''") + "'"; }

function renderCurlSnippet(example: DocExample, origin: string | null): string {
  const param = pathBindingOf(example);
  const binding = param?.binding;
  const rows = [
    '# POSIX shell; curl. Resource-id requests additionally require jq >=1.6.',
    '(', 'set -eu',
    origin === null ? ': "${ARAGON_BASE_URL:?Set ARAGON_BASE_URL}"; ORIGIN=$ARAGON_BASE_URL'
      : `ORIGIN=${shellQuote(origin)}`,
    ': "${ARAGON_API_KEY:?Set ARAGON_API_KEY}"',
    'printf "%s" "$ORIGIN" | LC_ALL=C grep -Eq ' +
      "'^https?://([A-Za-z0-9.-]+|\\[[0-9A-Fa-f:.]+\\])(:[0-9]{1,5})?$' || exit 2",
    ...(binding ? ['command -v jq >/dev/null || { echo "Requires jq >=1.6" >&2; exit 2; }',
      `: "\${${binding}:?Set ${binding}}"`,
      `case "$${binding}" in .|..) exit 2 ;; esac`,
      `resource_id=$(printf "%s" "$${binding}" | jq -sRr @uri)`,
      `path=${shellQuote(example.path.replace(`{${param?.name ?? 'id'}}`, ''))}`,
      `url="$ORIGIN${example.path.replace(`{${param?.name ?? 'id'}}`, '$resource_id')}"`] :
      [`url="$ORIGIN${example.path}"`]),
    example.responseKind === 'binary'
      ? 'work=$(mktemp -d "./.aragon-download.XXXXXXXX")' : 'work=$(mktemp -d)',
    'trap \'rm -f "$work/body" "$work/headers"; rmdir "$work"\' EXIT HUP INT TERM',
    ...(example.body ? ['payload=$(cat <<\'ARAGON_JSON\'', JSON.stringify(example.body, null, 2),
      'ARAGON_JSON', ')'] : []),
    `status=$(curl --silent --show-error --max-time 600 -X ${example.method} "$url" \\`,
    '  -H "Authorization: Bearer $ARAGON_API_KEY" \\',
    ...Object.entries(example.headers ?? {}).map(([header, value]) =>
      `  -H ${shellQuote(`${header}: ${value}`)} \\`),
    ...(example.body ? ["  -H 'Content-Type: application/json; charset=utf-8' \\",
      '  --data-binary "$payload" \\'] : []),
    '  --dump-header "$work/headers" --output "$work/body" --write-out "%{http_code}")',
    `case "$status" in ${example.successStatuses.join('|')}) ;;`,
    '  *) cat "$work/body" >&2; printf "\\nHTTP %s\\n" "$status" >&2; exit 1 ;; esac',
  ];
  if (example.responseKind === 'empty') rows.push('printf "HTTP 204\\n"');
  else rows.push(...renderCurlResponse(example));
  rows.push(')');
  return rows.join('\n');
}

function renderCurlResponse(example: DocExample): string[] {
  const mimes = (example.responseContentTypes ?? []).join('|');
  const rows = [
    'mime=$(awk \'tolower($1)=="content-type:" {$1=""; sub(/^ /, ""); print}\' ' +
      '"$work/headers" | tr -d "\\r" | tail -n 1 | cut -d ";" -f 1)',
    `case "$mime" in ${mimes}) ;; *) echo "Unexpected Content-Type" >&2; exit 1 ;; esac`,
  ];
  if (example.responseKind !== 'binary') return [...rows, 'cat "$work/body"'];
  const name = example.path.endsWith('/speech') ? 'aragon-output.mp3' : 'aragon-asset.bin';
  return [...rows, `mv "$work/body" ${shellQuote(name)}`, `printf '%s\\n' ${shellQuote(name)}`,
    '# Normal EOF cannot prove semantic audio completeness.'];
}
