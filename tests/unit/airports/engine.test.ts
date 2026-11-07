import { beforeEach, describe, expect, it } from 'vitest';
import { execute, queryOne } from '@/lib/db';
import { airportHealthSummary } from '@/lib/egress/airports/stats';
import { createAirport } from '@/lib/egress/airports/crud';
import { createNode, listNodes } from '@/lib/egress/nodes/crud';
import { countNodesByEngine, listCandidateNodeRows } from '@/lib/egress/nodes/repository';
import { orderNodes } from '@/lib/egress/nodes/selection';
import { recordNodeFailure, recordNodeSuccess, resetUnsupportedNodes } from '@/lib/egress/nodes/state';
import {
  AirportValidationError,
  coreNameFor,
  engineForProtocol,
  maskCredential,
  normalizeNodeDraft,
  slugify,
} from '@/lib/egress/nodes/validation';
import { bootstrapEgressCore, canDialProtocol } from '@/lib/egress/engine';
import { AIRPORT_PROTOCOLS, BUILTIN_PROTOCOLS } from '@/lib/egress/types';
import { STALE_SYNC_RUN_MS, syncAirport } from '@/lib/egress/subscribe/sync';
import { previewEgressPlan, putProviderEgress } from '@/lib/egress/binding';
import type { SubscriptionTransport } from '@/lib/egress/subscribe/fetch';
import { createProvider } from '@/lib/providers';
import type { AirportPublic } from '@/lib/types';
import { hysteria2Line, socks5Line, vlessLine } from './fixtures/appendix-a';
import { prepareTestEnv } from '../test-helpers';

/**
 * Which engine dials what, and the honest-degradation rule that follows from it: without
 * the core a `vless` node is `unsupported` - never `failing`. The node is fine, the engine
 * is missing, and a red badge the operator cannot clear from this screen would be a lie.
 */

const NOW = 1_700_000_000_000;

describe('protocol -> engine mapping', () => {
  beforeEach(() => {
    prepareTestEnv();
    delete process.env.AIRPORT_CORE;
  });

  it('maps socks5 and http to the builtin dialer and everything else to unsupported', () => {
    const expected: Record<string, string> = {
      socks5: 'builtin',
      http: 'builtin',
      vless: 'unsupported',
      vmess: 'unsupported',
      trojan: 'unsupported',
      ss: 'unsupported',
      hysteria2: 'unsupported',
      tuic: 'unsupported',
    };
    for (const protocol of AIRPORT_PROTOCOLS) {
      expect(engineForProtocol(protocol), protocol).toBe(expected[protocol]);
    }
    // Anything this build does not know at all is unsupported as well.
    expect(engineForProtocol('wireguard')).toBe('unsupported');
    expect(engineForProtocol('')).toBe('unsupported');
    expect(BUILTIN_PROTOCOLS).toEqual(['socks5', 'http']);
  });

  it('maps the six core protocols to core once AIRPORT_CORE=mihomo', () => {
    process.env.AIRPORT_CORE = 'mihomo';
    for (const protocol of ['socks5', 'http']) {
      expect(engineForProtocol(protocol), protocol).toBe('builtin');
    }
    for (const protocol of ['vless', 'vmess', 'trojan', 'ss', 'hysteria2', 'tuic']) {
      expect(engineForProtocol(protocol), protocol).toBe('core');
    }
    expect(engineForProtocol('wireguard')).toBe('unsupported');
    expect(canDialProtocol('vless')).toBe(true);
  });

  it('reports core protocols as undialable without the core', () => {
    expect(canDialProtocol('vless')).toBe(false);
    expect(canDialProtocol('socks5')).toBe(true);
  });

  it('suffixes a colliding core name instead of failing the sync', async () => {
    const airportA = createAirport({
      name: 'Alpha',
      subscriptionUrl: 'https://a.example.invalid/link?token=fake',
    });
    const airportB = createAirport({
      name: 'Beta',
      subscriptionUrl: 'https://b.example.invalid/link?token=fake',
    });
    const line = 'socks5://u:p@hk.example.invalid:1080#HK-1';
    const base = coreNameFor(airportA.id, 'HK-1', 'hk.example.invalid', 1080);
    // Another airport already squats on the name this sync would generate.
    execute(
      `INSERT INTO airport_nodes (id, airport_id, name, protocol, server, port, core_name,
         fingerprint, source, enabled, position, created_at, updated_at)
       VALUES ('squatter', ?, 'HK-1', 'socks5', 'hk.example.invalid', 1080, ?, 'fp-squatter',
         'manual', 1, 0, 1, 1)`,
      [airportB.id, base],
    );

    const transport: SubscriptionTransport = async () => ({
      body: line,
      contentType: 'text/plain',
      userinfo: null,
      bytes: line.length,
      redirectLocation: null,
    });
    const report = await syncAirport({ airportId: airportA.id, actor: 'admin', now: NOW, transport });
    expect(report.added).toBe(1);

    const stored = queryOne<{ core_name: string }>(
      'SELECT core_name FROM airport_nodes WHERE airport_id = ?',
      [airportA.id],
    );
    expect(stored?.core_name).not.toBe(base);
    expect(stored?.core_name?.startsWith(base)).toBe(true);
    expect(stored?.core_name).toMatch(/-[0-9a-f]{4}$/);
  });
});

describe('node validation and core naming', () => {
  beforeEach(() => {
    prepareTestEnv();
    delete process.env.AIRPORT_CORE;
  });

  it('builds a stable, unique core name per airport / name / endpoint', () => {
    const first = coreNameFor('abcdefgh-1111-2222-3333-444455556666', 'HK 01', 'hk.example.invalid', 443);
    expect(first).toMatch(/^ar-abcdefgh-hk-01-[0-9a-f]{4}$/);
    expect(coreNameFor('abcdefgh-1111-2222-3333-444455556666', 'HK 01', 'hk.example.invalid', 443)).toBe(first);
    // A different name, endpoint, port or airport is a different proxy name.
    expect(coreNameFor('abcdefgh-1111-2222-3333-444455556666', 'HK 02', 'hk.example.invalid', 443)).not.toBe(first);
    expect(coreNameFor('abcdefgh-1111-2222-3333-444455556666', 'HK 01', 'jp.example.invalid', 443)).not.toBe(first);
    expect(coreNameFor('abcdefgh-1111-2222-3333-444455556666', 'HK 01', 'hk.example.invalid', 8443)).not.toBe(first);
    expect(coreNameFor('zzzzzzzz-1111-2222-3333-444455556666', 'HK 01', 'hk.example.invalid', 443)).not.toBe(first);
    // A fully non-ASCII name keeps a hash suffix instead of inventing an ASCII slug.
    expect(coreNameFor('abcdefgh-1111-2222-3333-444455556666', '香港', 'hk.example.invalid', 443)).toMatch(
      /^ar-abcdefgh-node-[0-9a-f]{4}$/,
    );
    expect(slugify('  A B  ')).toBe('a-b');
  });

  it('lets the database refuse a duplicate core name as the last gate', () => {
    const airport = createAirport({
      name: 'Alpha',
      subscriptionUrl: 'https://a.example.invalid/link?token=fake',
    });
    const insert = (id: string, coreName: string): void => {
      execute(
        `INSERT INTO airport_nodes (id, airport_id, name, protocol, server, port, core_name,
           fingerprint, source, enabled, position, created_at, updated_at)
         VALUES (?, ?, 'n', 'vless', 'h.example.invalid', 443, ?, ?, 'manual', 1, 0, 1, 1)`,
        [id, airport.id, coreName, `fp-${id}`],
      );
    };
    insert('first', 'ar-name');
    expect(() => insert('second', 'ar-name')).toThrow(/UNIQUE constraint failed/);
  });

  it('validates port, protocol, server and the bounded text fields', () => {
    const base = { protocol: 'socks5', server: 'hk.example.invalid', port: 1080 };
    expect(normalizeNodeDraft(base)).toMatchObject({
      name: 'socks5-hk.example.invalid:1080',
      port: 1080,
      enabled: true,
      params: null,
    });
    expect(() => normalizeNodeDraft({ ...base, port: 0 })).toThrow(AirportValidationError);
    expect(() => normalizeNodeDraft({ ...base, port: 70_000 })).toThrow(
      'port must be an integer between 1 and 65535',
    );
    expect(() => normalizeNodeDraft({ ...base, port: 'abc' })).toThrow(/port must be/);
    expect(() => normalizeNodeDraft({ ...base, port: '1080' })).not.toThrow();
    expect(() => normalizeNodeDraft({ ...base, protocol: 'wireguard' })).toThrow(
      /protocol must be one of/,
    );
    expect(() => normalizeNodeDraft({ ...base, server: '  ' })).toThrow('server is required');
    expect(() => normalizeNodeDraft({ ...base, server: 'a b' })).toThrow(
      'server must not contain whitespace',
    );
    expect(() => normalizeNodeDraft({ ...base, name: 'x'.repeat(200) })).toThrow(/at most 120/);
    expect(() => normalizeNodeDraft({ ...base, note: 'x'.repeat(300) })).toThrow(/at most 200/);
    expect(normalizeNodeDraft({ ...base, enabled: 'yes' })).toMatchObject({ enabled: false });
    expect(maskCredential('user:secret')).toBe('••••cret');
    expect(maskCredential(null)).toBeNull();
    expect(maskCredential('')).toBeNull();
  });
});

describe('unsupported instead of failing', () => {
  let airport: AirportPublic;

  beforeEach(() => {
    prepareTestEnv();
    delete process.env.AIRPORT_CORE;
    airport = createAirport({
      name: 'Alpha',
      subscriptionUrl: 'https://a.example.invalid/link?token=fake',
    });
  });

  function add(protocol: string, server: string): string {
    return createNode({
      airportId: airport.id,
      raw: { name: `${protocol}-1`, protocol, server, port: 443, credential: 'secret' },
    }).id;
  }

  it('marks a core-only node unsupported and keeps it out of the candidate pool', () => {
    const vlessId = add('vless', 'vless.example.invalid');
    add('socks5', 'socks.example.invalid');

    // The insert path stores `unknown`; the *read* path is what answers "can this be
    // dialed", so a core-only node is excluded from the plan from the first second after
    // the import - no boot reconciliation and no probe required (D-1 / C-1).
    expect(
      listNodes({ airportId: airport.id }).data.find((node) => node.id === vlessId)?.health,
    ).toBe('unknown');
    expect(listCandidateNodeRows(airport.id, NOW).map((row) => row.protocol)).toEqual(['socks5']);
    expect(countNodesByEngine()).toEqual({ total: 2, supported: 1, unsupported: 1 });
    // ...and the airport summary agrees with the plan: 1 usable, 1 undialable.
    expect(airportHealthSummary(airport.id, NOW)).toMatchObject({
      nodes: 2,
      healthy: 1,
      unsupported: 1,
    });

    execute("UPDATE airport_nodes SET health = 'unsupported' WHERE id = ?", [vlessId]);
    expect(listNodes({ airportId: airport.id }).data.map((node) => node.health)).toEqual([
      'unsupported',
      'unknown',
    ]);
    // `unsupported` is excluded from rotation but is not a fault.
    expect(listCandidateNodeRows(airport.id, NOW).map((row) => row.protocol)).toEqual(['socks5']);
  });

  it('resets only the protocols the named engine supports', () => {
    const vlessId = add('vless', 'vless.example.invalid');
    const socksId = add('socks5', 'socks.example.invalid');
    execute("UPDATE airport_nodes SET health = 'unsupported', consecutive_failures = 2", []);

    expect(resetUnsupportedNodes('core', NOW)).toBe(1);
    const rows = listNodes({ airportId: airport.id }).data;
    const byId = new Map(rows.map((row) => [row.id, row]));
    expect(byId.get(vlessId)?.health).toBe('unknown');
    expect(byId.get(vlessId)?.consecutiveFailures).toBe(2);
    expect(byId.get(socksId)?.health).toBe('unsupported');
  });

  it('agrees with orderNodes about what "healthy" means (ok and unknown)', () => {
    const okId = add('socks5', 'a.example.invalid');
    const unknownId = add('socks5', 'b.example.invalid');
    const degradedId = add('socks5', 'c.example.invalid');
    const failingId = add('socks5', 'd.example.invalid');
    const unsupportedId = add('vless', 'e.example.invalid');

    recordNodeSuccess({ nodeId: okId, latencyMs: 10, source: 'patrol', now: NOW });
    recordNodeSuccess({ nodeId: degradedId, latencyMs: 5_000, source: 'patrol', now: NOW });
    recordNodeFailure({ nodeId: failingId, message: 'tunnel refused', source: 'patrol', now: NOW });
    // Out of cooldown again, so the tiering is about health and nothing else.
    execute('UPDATE airport_nodes SET cooldown_until = NULL WHERE id = ?', [failingId]);
    execute("UPDATE airport_nodes SET health = 'unsupported' WHERE id = ?", [unsupportedId]);

    const summary = airportHealthSummary(airport.id, NOW);
    expect(summary).toMatchObject({
      nodes: 5,
      healthy: 2,
      degraded: 1,
      failing: 1,
      unsupported: 1,
      cooling: 0,
    });

    const stubs = listCandidateNodeRows(airport.id, NOW).map((row) => ({
      id: row.id,
      airportId: row.airport_id,
      position: Number(row.position),
      health: row.health,
      cooldownUntil: row.cooldown_until === null ? null : Number(row.cooldown_until),
      consecutiveFailures: Number(row.consecutive_failures),
      enabled: Number(row.enabled) === 1,
      engine: 'builtin' as const,
      protocol: row.protocol,
      lastLatencyMs: row.last_latency_ms === null ? null : Number(row.last_latency_ms),
    }));
    // Five rows, one of them unsupported: the summary counts it, the plan does not.
    expect(stubs).toHaveLength(4);
    const { normal } = orderNodes({ stubs, strategy: 'failover', cursor: 0, now: NOW });
    expect(normal).toBe(summary.healthy);
    expect(stubs.some((stub) => stub.id === unknownId)).toBe(true);
  });
});

describe('the airport summary and the egress plan agree (D-1 / C-1)', () => {
  let airport: AirportPublic;

  beforeEach(() => {
    prepareTestEnv();
    delete process.env.AIRPORT_CORE;
    airport = createAirport({
      name: 'CoreOnly',
      subscriptionUrl: 'https://a.example.invalid/link?token=fake',
    });
  });

  function subscription(...lines: string[]): SubscriptionTransport {
    const body = lines.join('\n');
    return async () => ({
      body,
      contentType: 'text/plain; charset=utf-8',
      userinfo: null,
      bytes: body.length,
      redirectLocation: null,
    });
  }

  it('calls a core-less subscription unsupported instead of declaring it healthy', async () => {
    const report = await syncAirport({
      airportId: airport.id,
      actor: 'admin',
      now: NOW,
      transport: subscription(vlessLine(1), vlessLine(2), hysteria2Line('HY-1'), socks5Line('SOCKS-1')),
    });
    expect(report).toMatchObject({ status: 'ok', added: 4 });

    // Before the fix this read `{nodes: 4, healthy: 4, unsupported: 0}` - a perfectly green
    // airport with one dialable node, because `unsupported` came from a health column that
    // the import path never writes (D-1).
    const summary = airportHealthSummary(airport.id, NOW);
    expect(summary).toMatchObject({ nodes: 4, healthy: 1, unsupported: 3 });

    const provider = createProvider({
      name: 'Core-only pool',
      protocol: 'anthropic',
      baseUrl: 'https://upstream.example.invalid',
    });
    putProviderEgress(
      provider.id,
      { mode: 'airport', airportIds: [airport.id], allowDirectFallback: false },
      NOW,
    );
    const preview = previewEgressPlan(provider.id, NOW);
    // One usable node, three the engine cannot dial - the same number the summary shows.
    expect(preview.ordered.map((node) => node.name)).toEqual(['SOCKS-1']);
    expect(preview.excluded.protocol_unsupported).toBe(summary.unsupported);
  });

  it('turns the same rows usable once AIRPORT_CORE=mihomo, without touching them', async () => {
    await syncAirport({
      airportId: airport.id,
      actor: 'admin',
      now: NOW,
      transport: subscription(vlessLine(1), hysteria2Line('HY-1')),
    });
    expect(airportHealthSummary(airport.id, NOW)).toMatchObject({
      nodes: 2,
      healthy: 0,
      unsupported: 2,
    });

    // Nothing is rewritten in the table: the summary is computed at read time, so enabling
    // the engine is enough (and disabling it again takes the nodes right back out).
    process.env.AIRPORT_CORE = 'mihomo';
    expect(airportHealthSummary(airport.id, NOW)).toMatchObject({
      nodes: 2,
      healthy: 2,
      unsupported: 0,
    });
    delete process.env.AIRPORT_CORE;
    expect(airportHealthSummary(airport.id, NOW)).toMatchObject({ healthy: 0, unsupported: 2 });
  });

  /**
   * C-3, the boot half: `instrumentation.ts` calls `bootstrapEgressCore()` on every start,
   * with or without a core and with or without the airport patrol, so it is the one hook that
   * can always close the rows a killed process left `running`.
   */
  it('repairs a killed sync run at boot, whatever engine is configured', async () => {
    execute(
      `INSERT INTO airport_sync_runs (id, airport_id, started_at, finished_at, status, mode,
         added, updated, removed, unchanged, skipped, error, actor)
       VALUES ('boot-run', ?, ?, NULL, 'running', 'apply', 0, 0, 0, 0, 0, NULL, 'patrol')`,
      [airport.id, NOW - STALE_SYNC_RUN_MS - 60_000],
    );

    await bootstrapEgressCore();

    const row = queryOne<{ status: string; error: string | null }>(
      'SELECT status, error FROM airport_sync_runs WHERE id = ?',
      ['boot-run'],
    );
    expect(row).toEqual({ status: 'failed', error: 'interrupted' });
  });

  it('counts a leftover unsupported mark as unsupported, never as healthy', () => {
    createNode({
      airportId: airport.id,
      raw: { name: 'SOCKS-1', protocol: 'socks5', server: 's.example.invalid', port: 1080 },
    });
    execute("UPDATE airport_nodes SET health = 'unsupported' WHERE airport_id = ?", [airport.id]);
    expect(airportHealthSummary(airport.id, NOW)).toEqual({
      nodes: 1,
      healthy: 0,
      degraded: 0,
      failing: 0,
      unsupported: 1,
      cooling: 0,
    });
  });
});
