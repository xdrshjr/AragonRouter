import { readFileSync } from 'node:fs';
import net from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { applyConnectWindow } from '@/lib/net-window';

/** Node's own default on every supported runtime; the bug is that it is the default at all. */
const NODE_DEFAULT_MS = 250;

describe('the process connect window (media diagnosis F2)', () => {
  const original = net.getDefaultAutoSelectFamilyAttemptTimeout();

  afterEach(() => {
    net.setDefaultAutoSelectFamilyAttemptTimeout(original);
  });

  it('widens_the_happy_eyeballs_window_so_a_slow_address_is_not_abandoned', async () => {
    net.setDefaultAutoSelectFamilyAttemptTimeout(NODE_DEFAULT_MS);

    await applyConnectWindow();

    // A CDN address that answers in ~700 ms is reachable; only the 250 ms window made it look
    // dead, and a connect-phase timeout is what turned a paid submission into `submission_unknown`.
    expect(net.getDefaultAutoSelectFamilyAttemptTimeout()).toBe(1500);
  });

  it('leaves_the_reader_available_before_the_server_starts', () => {
    // The setting is process-wide and readable without touching the network: this test only
    // guards the premise `applyConnectWindow` relies on.
    expect(typeof net.setDefaultAutoSelectFamilyAttemptTimeout).toBe('function');
    expect(original).toBeGreaterThan(0);
  });

  it('keeps_every_node_scheme_import_out_of_the_instrumentation_hook', () => {
    // `instrumentation.ts` is compiled for the Edge runtime too, where a `node:` import fails the
    // build with UnhandledSchemeError and every page answers 500 under `next dev`. The hook is the
    // one file that must therefore name no `node:` module at all; such work lives in a module it
    // imports from inside the nodejs branch (`@/lib/net-window`), which the Edge compilation drops.
    const source = readFileSync('src/instrumentation.ts', 'utf8');
    expect(source).not.toMatch(/from ['"]node:|import\(['"]node:/);
    expect(source).toContain("import('@/lib/net-window')");
  });
});
