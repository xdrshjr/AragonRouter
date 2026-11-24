/**
 * Second transport probe: what exactly does the fast failure carry?
 *
 * `upstream-keepalive-probe.mjs` showed the first calls to the ARK endpoint failing in
 * 255-366 ms with `TypeError: fetch failed` / `ETIMEDOUT`, while later calls answered 401 in
 * 216 ms (reused socket) or ~650 ms (fresh TLS). This probe keeps the whole cause chain of
 * every failure, so the diagnosis can name the layer instead of guessing:
 *
 *   cause.code  ETIMEDOUT + cause.address/port   -> the TCP connect never completed
 *   cause.code  UND_ERR_SOCKET / "other side closed" -> a pooled socket died on reuse
 *   cause.errors[]                                -> happy-eyeballs: one family lost the race
 *
 * Usage: node upstream-failure-detail.mjs [attempts]
 */

const URL_UNDER_TEST = process.argv[3] ?? 'https://ark.cn-beijing.volces.com/api/v3/contents/generations/tasks';
const ATTEMPTS = Number(process.argv[2] ?? 10);

const BODY = JSON.stringify({ model: 'probe', content: [{ type: 'text', text: 'ping' }] });

/** Flatten an error and its causes into one JSON-safe object. */
function describe(error, depth = 0) {
  if (!error || depth > 4) return null;
  const out = {
    name: error.name,
    message: error.message,
    code: error.code,
    errno: error.errno,
    syscall: error.syscall,
    address: error.address,
    port: error.port,
  };
  const cause = error.cause ? describe(error.cause, depth + 1) : undefined;
  if (cause) out.cause = cause;
  if (Array.isArray(error.errors)) out.errors = error.errors.map((inner) => describe(inner, depth + 1));
  for (const key of Object.keys(out)) if (out[key] === undefined) delete out[key];
  return out;
}

async function attempt(index) {
  const started = Date.now();
  try {
    // A fresh dispatcher-equivalent cannot be forced from here, so each attempt is exactly
    // what the router does: the process-wide pool, which may or may not hold a socket.
    const response = await fetch(URL_UNDER_TEST, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer probe-not-a-key' },
      body: BODY,
    });
    await response.text();
    console.log(`#${index} ${String(Date.now() - started).padStart(6)} ms HTTP ${response.status}`);
  } catch (error) {
    console.log(`#${index} ${String(Date.now() - started).padStart(6)} ms FAILED ${JSON.stringify(describe(error))}`);
  }
}

console.log(`target: ${URL_UNDER_TEST}`);
console.log(`node:   ${process.version}`);
for (let index = 1; index <= ATTEMPTS; index += 1) {
  await attempt(index);
  await new Promise((resolve) => setTimeout(resolve, 300));
}
