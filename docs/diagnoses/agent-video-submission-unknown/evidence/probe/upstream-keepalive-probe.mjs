/**
 * Transport probe: does the upstream edge close an *idle* keepalive socket while Node's
 * global `fetch` (undici, the code path every direct media call takes) still believes the
 * socket is reusable?
 *
 * If it does, the first POST after an idle period is written to a socket the peer has
 * already closed. undici surfaces that as `UND_ERR_SOCKET` ("other side closed") *after*
 * the request bytes were handed to the socket, which the media gateway reads as
 * `networkPhaseOf(...) === 'maybe_sent'` and classifies as `submission_unknown`.
 *
 * The probe sends unauthenticated POSTs (the upstream answers 401, spending nothing) after
 * an increasing idle period, and records for each one whether the call answered or failed
 * on the transport. A failure window that ends exactly at undici's 4 s default
 * `keepAliveTimeout` is the fingerprint of the bug.
 *
 * Usage: node upstream-keepalive-probe.mjs [url] [delays...]
 *   run it ON the router host, with the same Node version the service uses.
 */

const url = process.argv[2] ?? 'https://ark.cn-beijing.volces.com/api/v3/contents/generations/tasks';
const delays = process.argv.slice(3).map(Number);
const DELAYS = delays.length > 0 ? delays : [0, 1, 2, 3, 3.5, 4.5, 6, 10, 15, 30];

const BODY = JSON.stringify({ model: 'probe', content: [{ type: 'text', text: 'ping' }] });

/** One POST; never throws, always reports what the transport did. */
async function post() {
  const started = Date.now();
  try {
    const response = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer probe-not-a-key' },
      body: BODY,
    });
    // Drain so the socket can go back to the pool.
    await response.text();
    return { ok: true, status: response.status, ms: Date.now() - started };
  } catch (error) {
    return {
      ok: false,
      ms: Date.now() - started,
      name: error?.name,
      code: error?.code ?? error?.cause?.code,
      message: String(error?.message ?? error),
    };
  }
}

/** Report one probe line. */
function report(label, result) {
  const outcome = result.ok ? `HTTP ${result.status}` : `ERR ${result.code ?? result.name}: ${result.message}`;
  console.log(`${label.padEnd(18)} ${String(result.ms).padStart(6)} ms  ${outcome}`);
}

const sleep = (seconds) => new Promise((resolve) => setTimeout(resolve, seconds * 1000));

console.log(`target: ${url}`);
console.log(`node:   ${process.version}\n`);

// Warm the pool: one call whose socket every later call may reuse.
report('warmup', await post());

for (const delay of DELAYS) {
  await sleep(delay);
  report(`idle ${delay}s then POST`, await post());
}
