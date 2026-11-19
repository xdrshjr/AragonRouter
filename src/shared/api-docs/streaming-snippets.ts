import type { DocExample, SnippetLanguage } from './types';
import { renderPowerShellPrelude } from './powershell-snippets';

const NODE_REQUEST = 'await fetch';

/** Render incremental SSE clients; chunk boundaries never define event boundaries. */
export function renderStreamingSnippet(
  example: DocExample, language: SnippetLanguage, origin: string | null,
): string {
  if (language === 'node') return renderNodeStream(example, origin);
  if (language === 'python') return renderPythonStream(example, origin);
  if (language === 'powershell') return renderPowerShellStream(example, origin);
  return renderCurlStream(example, origin);
}

const NODE_STREAM_READER: readonly string[] = [
    'const decoder = new TextDecoder("utf-8");',
    'let pending = "", eventLines = [], ended = false, afterCr = false;',
    'function acceptEvent(lines) {',
    '  const data = lines.filter(line => line.startsWith("data:"))',
    '    .map(line => line.slice(5).replace(/^ /, "")).join("\\n");',
    '  if (!data) return;',
    '  if (data === "[DONE]") { ended = true; return; }',
    '  const event = JSON.parse(data);',
    '  if (event.type === "error" || event.error != null)',
    '    throw new Error(JSON.stringify(event.error));',
    '  if (event.type === "message_stop") { ended = true; return; }',
    '  process.stdout.write(event.choices?.[0]?.delta?.content || event.delta?.text || "");',
    '}',
    'try {',
    '  for await (const chunk of response.body) {',
    '    for (const character of decoder.decode(chunk, { stream: true })) {',
    '      if (afterCr && character === "\\n") { afterCr = false; continue; }',
    '      afterCr = character === "\\r";',
    '      if (character === "\\r" || character === "\\n") {',
    '        if (pending === "") { acceptEvent(eventLines); eventLines = []; }',
    '        else eventLines.push(pending);',
    '        pending = "";',
    '      } else pending += character;',
    '      if (ended) break;',
    '    }',
    '    if (ended) break;',
    '  }',
    '  if (!ended) throw new Error(' +
      '"SSE ended without a terminal marker; output may be truncated");',
    '} catch (error) {',
    '  console.error("Partial output retained; generation outcome unknown"); throw error;',
    '}',
];

function renderNodeStream(example: DocExample, origin: string | null): string {
  const headers = JSON.stringify({ ...example.headers,
    'Content-Type': 'application/json; charset=utf-8' });
  return [
    '// Node.js >=22.5; .mjs. Keep partial output on failure; never resubmit automatically.',
    `const origin = ${origin === null ? 'process.env.ARAGON_BASE_URL' : JSON.stringify(origin)};`,
    'if (!origin || !process.env.ARAGON_API_KEY) throw new Error("Set gateway environment");',
    'const base = new URL(origin);',
    'if (!["http:","https:"].includes(base.protocol) || base.origin !== origin || base.username)',
    '  throw new Error("Expected a pure http(s) origin");',
    `const headers = ${headers};`,
    'headers.Authorization = "Bearer " + process.env.ARAGON_API_KEY;',
    `const response = ${NODE_REQUEST}(origin + ${JSON.stringify(example.path)}, {`,
    '  method: "POST", headers, redirect: "error", signal: AbortSignal.timeout(600000),',
    `  body: JSON.stringify(${JSON.stringify(example.body)}),`, '});',
    'if (response.status !== 200) throw new Error("HTTP " + response.status + ": " +',
    '  await response.text());',
    'if ((response.headers.get("content-type") || "").split(";")[0] !== "text/event-stream")',
    '  throw new Error("Expected text/event-stream");',
    ...NODE_STREAM_READER,
  ].join('\n');
}

const PYTHON_STREAM_READER: readonly string[] = [
    '    def read_lines():',
    '        decoder = codecs.getincrementaldecoder("utf-8")()',
    '        pending, after_cr = "", False',
    '        for chunk in response.iter_content(chunk_size=1):',
    '            if time.monotonic() >= deadline: raise TimeoutError("SSE total budget exceeded")',
    '            for character in decoder.decode(chunk):',
    '                if after_cr and character == "\\n":',
    '                    after_cr = False; continue',
    '                after_cr = character == "\\r"',
    '                if character in ("\\r", "\\n"):',
    '                    yield pending',
    '                    pending = ""',
    '                else: pending += character',
    '        decoder.decode(b"", final=True)',
    '    lines, ended = [], False',
    '    try:',
    '        for line in read_lines():',
    '            if time.monotonic() >= deadline: raise TimeoutError("SSE total budget exceeded")',
    '            if line:', '                lines.append(line)', '                continue',
    '            data = "\\n".join(item[5:].lstrip(" ") for item in lines',
    '                             if item.startswith("data:"))', '            lines = []',
    '            if not data: continue',
    '            if data == "[DONE]": ended = True; break', '            event = json.loads(data)',
    '            if event.get("type") == "error" or event.get("error") is not None:',
    '                raise RuntimeError(str(event.get("error")))',
    '            if event.get("type") == "message_stop": ended = True; break',
    '            choices = event.get("choices", [])',
    '            text = (choices[0].get("delta", {}).get("content", "") if choices',
    '                    else event.get("delta", {}).get("text", ""))',
    '            print(text, end="", flush=True)',
    '        if not ended: raise RuntimeError("Truncated SSE: no terminal marker")',
    '    except BaseException:',
    '        print("\\nPartial output retained; generation outcome unknown")', '        raise',
];

function renderPythonStream(example: DocExample, origin: string | null): string {
  return [
    '# Python 3 + requests; save as a .py file. Preserve partial output; no retries.',
    'import codecs, json, os, subprocess, sys, time',
    'from urllib.parse import urlsplit',
    'SSE_TOTAL_SECONDS = 600',
    '# The supervising process bounds headers and body, including slow-drip responses.',
    'if sys.argv[1:] != ["--aragon-stream-worker"]:',
    '    worker = subprocess.Popen([sys.executable, "-u", __file__, "--aragon-stream-worker"])',
    '    try:',
    '        status = worker.wait(timeout=SSE_TOTAL_SECONDS)',
    '    except subprocess.TimeoutExpired:',
    '        worker.kill(); worker.wait()',
    '        raise TimeoutError(' +
      '"SSE total budget exceeded; partial output retained; outcome unknown")',
    '    except BaseException:',
    '        if worker.poll() is None: worker.kill()',
    '        worker.wait(); raise',
    '    raise SystemExit(status)',
    'import requests',
    `origin = ${origin === null ? 'os.environ.get("ARAGON_BASE_URL")' : JSON.stringify(origin)}`,
    'key = os.environ.get("ARAGON_API_KEY")',
    'if not origin or not key: raise RuntimeError("Set gateway environment")',
    'parsed = urlsplit(origin)',
    'if (parsed.scheme not in ("http", "https") or not parsed.netloc or parsed.username or',
    '        parsed.path or parsed.query or parsed.fragment): raise RuntimeError("Invalid origin")',
    `headers = json.loads(${JSON.stringify(JSON.stringify(example.headers ?? {}))})`,
    'headers.update({"Authorization": "Bearer " + key,',
    '                "Content-Type": "application/json; charset=utf-8"})',
    `payload = json.loads(${JSON.stringify(JSON.stringify(example.body))})`,
    'deadline = time.monotonic() + SSE_TOTAL_SECONDS',
    `with requests.post(origin + ${JSON.stringify(example.path)}, headers=headers, json=payload,`,
    '                   stream=True, timeout=(30, 30), allow_redirects=False) as response:',
    '    if response.status_code != 200: raise RuntimeError("HTTP %s: %s" %',
    '        (response.status_code, response.text))',
    '    if response.headers.get("Content-Type", "").split(";")[0] != "text/event-stream":',
    '        raise RuntimeError("Expected text/event-stream")',
    ...PYTHON_STREAM_READER,
  ].join('\n');
}

const POWERSHELL_STREAM_READER: readonly string[] = [
    '$clock = [Diagnostics.Stopwatch]::StartNew()',
    '$response = $null; $stream = $null; $reader = $null',
    'try {',
    '  $response = $client.SendAsync($request,',
    '    [Net.Http.HttpCompletionOption]::ResponseHeadersRead).GetAwaiter().GetResult()',
    '  if ([int]$response.StatusCode -ne 200) { throw ("HTTP " + [int]$response.StatusCode) }',
    '  if ($response.Content.Headers.ContentType.MediaType -ne "text/event-stream") {',
    '    throw "Expected text/event-stream"', '  }',
    '  $stream = $response.Content.ReadAsStreamAsync().GetAwaiter().GetResult()',
    '  $reader = New-Object IO.StreamReader($stream, [Text.Encoding]::UTF8)',
    '  $lines = New-Object Collections.Generic.List[string]', '  $ended = $false',
    '  while (-not $ended) {',
    '    $remaining = 600000 - $clock.ElapsedMilliseconds',
    '    if ($remaining -le 0) { throw "SSE total budget exceeded" }',
    '    $task = $reader.ReadLineAsync()',
    '    if (-not $task.Wait([int]$remaining)) { throw "SSE total budget exceeded" }',
    '    $line = $task.GetAwaiter().GetResult()', '    if ($null -eq $line) { break }',
    '    if ($line -ne "") { $lines.Add($line); continue }',
    '    $parts = @($lines | Where-Object { $_.StartsWith("data:") } |',
    '      ForEach-Object { $_.Substring(5).TrimStart([char]32) })',
    '    $lines.Clear(); $data = $parts -join "`n"', '    if (-not $data) { continue }',
    '    if ($data -eq "[DONE]") { $ended = $true; continue }',
    '    $event = $data | ConvertFrom-Json',
    '    if ($event.type -eq "error" -or $null -ne $event.error) {',
    '      throw ($event.error | ConvertTo-Json -Depth 5)', '    }',
    '    if ($event.type -eq "message_stop") { $ended = $true; continue }',
    '    if ($event.choices) { [Console]::Write($event.choices[0].delta.content) }',
    '    elseif ($event.delta.text) { [Console]::Write($event.delta.text) }', '  }',
    '  if (-not $ended) { throw "Truncated SSE: no terminal marker; partial output retained" }',
    '} finally {',
    '  if ($reader) { $reader.Dispose() }; if ($stream) { $stream.Dispose() }',
    '  if ($response) { $response.Dispose() }',
    '  $request.Dispose(); $client.Dispose(); $handler.Dispose()', '}',
];

function renderPowerShellStream(example: DocExample, origin: string | null): string {
  return [
    ...renderPowerShellPrelude(example, origin),
    'Add-Type -AssemblyName System.Net.Http',
    '$handler = New-Object System.Net.Http.HttpClientHandler',
    '$handler.AllowAutoRedirect = $false',
    '$client = New-Object System.Net.Http.HttpClient($handler)',
    '$client.Timeout = [TimeSpan]::FromSeconds(600)',
    '$request = New-Object System.Net.Http.HttpRequestMessage([Net.Http.HttpMethod]::Post, $url)',
    'foreach ($header in $headers.GetEnumerator()) {',
    '  [void]$request.Headers.TryAddWithoutValidation($header.Key, [string]$header.Value)', '}',
    '$request.Content = New-Object System.Net.Http.ByteArrayContent(,$body)',
    '$request.Content.Headers.ContentType =',
    '  [Net.Http.Headers.MediaTypeHeaderValue]::Parse("application/json; charset=utf-8")',
    ...POWERSHELL_STREAM_READER,
  ].join('\n');
}

function renderCurlStream(example: DocExample, origin: string | null): string {
  const body = JSON.stringify(example.body, null, 2);
  const quote = (value: string): string => "'" + value.replace(/'/g, "'\\''") + "'";
  return [
    '# POSIX shell + curl; displays raw SSE events. Check the protocol terminal marker.',
    '(', 'set -eu',
    origin === null ? ': "${ARAGON_BASE_URL:?Set ARAGON_BASE_URL}"; ORIGIN=$ARAGON_BASE_URL'
      : `ORIGIN=${quote(origin)}`,
    ': "${ARAGON_API_KEY:?Set ARAGON_API_KEY}"',
    'printf "%s" "$ORIGIN" | LC_ALL=C grep -Eq ' +
      "'^https?://([A-Za-z0-9.-]+|\\[[0-9A-Fa-f:.]+\\])(:[0-9]{1,5})?$' || exit 2",
    'work=$(mktemp -d)',
    'trap \'rm -f "$work/headers"; rmdir "$work"\' EXIT HUP INT TERM',
    'payload=$(cat <<\'ARAGON_JSON\'', body, 'ARAGON_JSON', ')',
    '# --fail-with-body rejects HTTP errors; the final check also rejects redirects.',
    `status=$(curl --no-buffer --silent --show-error --fail-with-body --max-time 600 \\`,
    `  -X POST "$ORIGIN${example.path}" -H "Authorization: Bearer $ARAGON_API_KEY" \\`,
    ...Object.entries(example.headers ?? {}).map(([name, value]) =>
      `  -H ${quote(name + ': ' + value)} \\`),
    "  -H 'Content-Type: application/json; charset=utf-8' --data-binary \"$payload\" \\",
    '  --dump-header "$work/headers" --output /dev/stderr --write-out "%{http_code}")',
    '[ "$status" = 200 ] || { echo "Unexpected HTTP $status" >&2; exit 1; }',
    'grep -Ei \'^content-type:[[:space:]]*text/event-stream\' "$work/headers" >/dev/null || exit 1',
    '# OpenAI: [DONE]; Anthropic: message_stop, error means failure.',
    '# EOF without the marker means possible truncation; do not automatically resend.', ')',
  ].join('\n');
}
