/**
 * Fourth transport probe: prove the mechanism, not just the symptom.
 *
 * Node 20+ enables `autoSelectFamily` (happy eyeballs) by default with a 250 ms window per
 * address attempt: `net.connect(...)` gives up on an address that has not completed its
 * handshake in `autoSelectFamilyAttemptTimeout` and reports `ETIMEDOUT`. One of the media
 * upstream's A records answers well above that window, so a *fresh* connection to it is
 * abandoned at 250 ms - exactly the latency the production failures were logged with
 * (request_logs.latency_ms 258 / 268 / 290).
 *
 * Same address, same port, both settings: only the flag differs.
 *
 * Usage: node connect-window-probe.mjs [address] [port]
 */

import net from 'node:net';

const address = process.argv[2] ?? '180.184.47.154';
const port = Number(process.argv[3] ?? 443);

/** One connect with the given autoSelectFamily setting, measured; never throws. */
function connect(autoSelectFamily) {
  return new Promise((resolve) => {
    const started = Date.now();
    const socket = net.connect({ host: address, port, autoSelectFamily, timeout: 8000 });
    const done = (result) => {
      socket.destroy();
      resolve({ autoSelectFamily, ms: Date.now() - started, ...result });
    };
    socket.once('connect', () => done({ ok: true }));
    socket.once('timeout', () => done({ ok: false, code: 'PROBE_TIMEOUT' }));
    socket.once('error', (error) => done({ ok: false, code: error.code, message: error.message }));
  });
}

console.log(`target: ${address}:${port}`);
console.log(`node:   ${process.version}`);
console.log(`default autoSelectFamilyAttemptTimeout: ${net.getDefaultAutoSelectFamilyAttemptTimeout()} ms\n`);

for (const autoSelectFamily of [true, false, true, false]) {
  const result = await connect(autoSelectFamily);
  const outcome = result.ok ? 'connected' : `${result.code} ${result.message ?? ''}`.trim();
  console.log(`autoSelectFamily=${String(autoSelectFamily).padEnd(5)} ${String(result.ms).padStart(5)} ms  ${outcome}`);
}
