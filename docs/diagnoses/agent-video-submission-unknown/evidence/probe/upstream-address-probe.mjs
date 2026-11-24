/**
 * Third transport probe: per-address TCP reachability of the media upstream.
 *
 * The host resolves the ARK endpoint to one IPv4 and one IPv6 address, while its own eth0
 * carries only a link-local IPv6 address. Node's `fetch` (undici) runs happy-eyeballs with
 * `autoSelectFamilyAttemptTimeout` = 250 ms by default, so an address family that cannot be
 * reached is not a fatal error by itself - but the way it fails, and how long it takes,
 * decides whether the router classifies the call as "maybe sent" or "never sent".
 *
 * This probe connects to each address in turn and prints the error code, the syscall and the
 * elapsed time, which is the fingerprint to compare with the production failures
 * (`request_logs.latency_ms` 258 / 268 / 290).
 *
 * Usage: node upstream-address-probe.mjs [host]
 */

import net from 'node:net';
import dns from 'node:dns/promises';

const host = process.argv[2] ?? 'ark.cn-beijing.volces.com';
const PORT = 443;
const CONNECT_TIMEOUT_MS = 8000;

/** One TCP connect, measured; never throws. */
function connect(address, family) {
  return new Promise((resolve) => {
    const started = Date.now();
    const socket = net.connect({ host: address, port: PORT, family, timeout: CONNECT_TIMEOUT_MS });
    const finish = (result) => {
      socket.destroy();
      resolve({ address, family, ms: Date.now() - started, ...result });
    };
    socket.once('connect', () => finish({ ok: true }));
    socket.once('timeout', () => finish({ ok: false, code: 'PROBE_TIMEOUT', syscall: 'connect' }));
    socket.once('error', (error) =>
      finish({ ok: false, code: error.code, syscall: error.syscall, message: error.message }),
    );
  });
}

const [v4, v6] = await Promise.all([
  dns.resolve4(host).catch(() => []),
  dns.resolve6(host).catch(() => []),
]);

console.log(`host: ${host}`);
console.log(`A:    ${v4.join(', ') || '(none)'}`);
console.log(`AAAA: ${v6.join(', ') || '(none)'}`);
console.log(`node: ${process.version}\n`);

for (const family of [4, 6]) {
  for (const address of family === 4 ? v4 : v6) {
    for (let round = 1; round <= 2; round += 1) {
      const result = await connect(address, family);
      const outcome = result.ok ? 'connected' : `${result.code} (${result.syscall ?? 'no syscall'})`;
      console.log(`v${family} ${address.padEnd(42)} round ${round}  ${String(result.ms).padStart(5)} ms  ${outcome}`);
    }
  }
}
