import { describe, expect, it } from 'vitest';
import {
  CORE_PROXY_PROTOCOLS,
  coreProxyFromRow,
  generateCoreConfig,
  groupName,
  lanePort,
  type CoreNodeRow,
} from '@/lib/egress/core/config';

/**
 * Generation of the mihomo `config.yaml`.
 *
 * One wrong field name makes mihomo reject the *entire* configuration, taking every core
 * node down at once, so the protocol mapping table is asserted field by field against spec
 * §3.6.3 and the generated YAML is checked to contain every enabled node exactly once.
 */

const API_PORT = 19_090;

function row(overrides: Partial<CoreNodeRow> = {}): CoreNodeRow {
  return {
    core_name: 'ar-abcdefgh-hk-01-1a2b',
    protocol: 'vless',
    server: 'hk.example-airport.invalid',
    port: 443,
    params: { type: 'tcp', security: 'reality', pbk: 'public-key', sid: 'short-id', flow: 'xtls-rprx-vision', fp: 'chrome' },
    transport: null,
    security: null,
    sni: 'www.example.invalid',
    credential: '11111111-2222-4333-8444-555555555555',
    ...overrides,
  };
}

function build(rows: CoreNodeRow[], lanes = 4): ReturnType<typeof generateCoreConfig> {
  return generateCoreConfig({ apiPort: API_PORT, apiSecret: 'core-secret', lanes, rows });
}

describe('generateCoreConfig', () => {
  it('contains every enabled node, and only those', () => {
    const rows = [
      row({ core_name: 'ar-a' }),
      row({ core_name: 'ar-b', server: 'jp.example.invalid' }),
      row({
        core_name: 'ar-c',
        protocol: 'ss',
        params: { method: 'aes-256-gcm' },
        credential: 'ss-pass',
      }),
    ];
    const config = build(rows);
    expect(config.proxies).toEqual(['ar-a', 'ar-b', 'ar-c']);
    for (const name of config.proxies) expect(config.yaml).toContain(`name: "${name}"`);
    expect(config.skipped).toEqual([]);
    expect(config.yaml).toContain('mixed-port: 0');
    expect(config.yaml).toContain('allow-lan: false');
    expect(config.yaml).toContain(`external-controller: 127.0.0.1:${API_PORT}`);
    expect(config.yaml).toContain('secret: "core-secret"');
  });

  it('leaves an unmappable or duplicate node out and explains why', () => {
    const config = build([
      row({ core_name: 'ar-dup' }),
      row({ core_name: 'ar-dup', server: 'other.example.invalid' }),
      row({ core_name: null }),
      row({ core_name: 'ar-nocred', credential: null }),
      row({ core_name: 'ar-socks', protocol: 'socks5' }),
      row({ core_name: 'ar-noport', port: 0 }),
    ]);
    expect(config.proxies).toEqual(['ar-dup']);
    expect(config.skipped).toEqual([
      'ar-dup: duplicate core name',
      'vless hk.example-airport.invalid:443: the node has no core name',
      'ar-nocred: vless node has no uuid',
      'ar-socks: protocol socks5 is not supported by the egress core',
      'ar-noport: the node has no server or port',
    ]);
  });

  it('emits one lane per requested lane, capped by the usable proxies', () => {
    const config = build([row({ core_name: 'ar-a' }), row({ core_name: 'ar-b' })], 4);
    // Two proxies cannot fill four lanes: mihomo cannot declare an empty select group.
    expect(config.lanes).toHaveLength(2);
    expect(config.lanes).toEqual([
      { index: 0, port: API_PORT + 1, group: 'aragon-lane-0' },
      { index: 1, port: API_PORT + 2, group: 'aragon-lane-1' },
    ]);
    for (const lane of config.lanes) {
      expect(config.yaml).toContain(`name: "${lane.group}", type: mixed, port: ${lane.port}`);
      expect(config.yaml).toContain(`listen: 127.0.0.1, proxy: "${lane.group}"`);
    }
    expect(config.yaml).toContain('  - MATCH,aragon-lane-0');
    expect(lanePort(API_PORT, 3)).toBe(API_PORT + 4);
    expect(groupName(3)).toBe('aragon-lane-3');
  });

  it('caps the lane count at eight and survives an empty pool', () => {
    const many = Array.from({ length: 12 }, (_, index) => row({ core_name: `ar-${index}` }));
    expect(build(many, 12).lanes).toHaveLength(8);

    const empty = build([], 4);
    expect(empty.proxies).toEqual([]);
    expect(empty.lanes).toEqual([]);
    expect(empty.yaml).toContain('proxies: []');
    expect(empty.yaml).toContain('proxy-groups: []');
    expect(empty.yaml).toContain('listeners: []');
    expect(empty.yaml).toContain('  - MATCH,DIRECT');
  });

  it('omits the secret key when the core runs without one', () => {
    const config = generateCoreConfig({ apiPort: API_PORT, apiSecret: '', lanes: 1, rows: [row()] });
    expect(config.yaml).not.toContain('secret:');
    expect(config.yaml).toContain('external-controller: 127.0.0.1:19090');
  });
});

describe('protocol -> core field mapping (§3.6.3)', () => {
  it('maps vless with reality, transport and fingerprint', () => {
    const mapped = coreProxyFromRow(row());
    expect(mapped).not.toHaveProperty('reason');
    if ('reason' in mapped) throw new Error(mapped.reason);
    expect(mapped.entry).toMatchObject({
      name: 'ar-abcdefgh-hk-01-1a2b',
      type: 'vless',
      server: 'hk.example-airport.invalid',
      port: 443,
      uuid: '11111111-2222-4333-8444-555555555555',
      network: 'tcp',
      tls: true,
      servername: 'www.example.invalid',
      flow: 'xtls-rprx-vision',
      'client-fingerprint': 'chrome',
      'reality-opts': { 'public-key': 'public-key', 'short-id': 'short-id' },
      udp: false,
    });
  });

  it('defaults the vless fingerprint to chrome and drops an absent reality block', () => {
    const mapped = coreProxyFromRow(
      row({ params: { type: 'ws', security: 'tls' }, sni: 'ws.example.invalid' }),
    );
    if ('reason' in mapped) throw new Error(mapped.reason);
    expect(mapped.entry).toMatchObject({
      network: 'ws',
      tls: true,
      servername: 'ws.example.invalid',
      'client-fingerprint': 'chrome',
    });
    expect(mapped.entry).not.toHaveProperty('reality-opts');
    expect(mapped.entry).not.toHaveProperty('flow');
  });

  it('maps vmess with alterId, cipher and the ws options', () => {
    const mapped = coreProxyFromRow(
      row({
        protocol: 'vmess',
        params: { aid: '2', scy: 'aes-128-gcm', type: 'ws', path: '/vm', host: 'vm.example.invalid' },
        security: 'tls',
      }),
    );
    if ('reason' in mapped) throw new Error(mapped.reason);
    expect(mapped.entry).toMatchObject({
      type: 'vmess',
      alterId: 2,
      cipher: 'aes-128-gcm',
      network: 'ws',
      'ws-opts': { path: '/vm', headers: { Host: 'vm.example.invalid' } },
      tls: true,
      udp: false,
    });
  });

  it('maps trojan and hysteria2 with sni and skip-cert-verify', () => {
    const trojan = coreProxyFromRow(
      row({ protocol: 'trojan', credential: 'trojan-pass', params: { sni: 't.example.invalid', insecure: '1' } }),
    );
    if ('reason' in trojan) throw new Error(trojan.reason);
    expect(trojan.entry).toMatchObject({
      type: 'trojan',
      password: 'trojan-pass',
      sni: 't.example.invalid',
      'skip-cert-verify': true,
      udp: false,
    });

    const hysteria = coreProxyFromRow(
      row({
        protocol: 'hysteria2',
        credential: 'hy-pass',
        params: { sni: 'h.example.invalid', allowInsecure: 'true' },
      }),
    );
    if ('reason' in hysteria) throw new Error(hysteria.reason);
    expect(hysteria.entry).toMatchObject({
      type: 'hysteria2',
      password: 'hy-pass',
      sni: 'h.example.invalid',
      'skip-cert-verify': true,
    });
  });

  it('maps ss with its cipher and tuic with both halves of the credential', () => {
    const ss = coreProxyFromRow(
      row({ protocol: 'ss', params: { method: 'chacha20-ietf-poly1305' }, credential: 'ss-pass' }),
    );
    if ('reason' in ss) throw new Error(ss.reason);
    expect(ss.entry).toMatchObject({ type: 'ss', cipher: 'chacha20-ietf-poly1305', password: 'ss-pass' });

    const tuic = coreProxyFromRow(
      row({
        protocol: 'tuic',
        credential: '11111111-2222-4333-8444-555555555555:tuic-pass',
        params: { sni: 'u.example.invalid' },
      }),
    );
    if ('reason' in tuic) throw new Error(tuic.reason);
    expect(tuic.entry).toMatchObject({
      type: 'tuic',
      uuid: '11111111-2222-4333-8444-555555555555',
      password: 'tuic-pass',
      sni: 'u.example.invalid',
    });
  });

  it('maps exactly the six core protocols and refuses the builtin ones', () => {
    expect(CORE_PROXY_PROTOCOLS).toEqual(['vless', 'vmess', 'trojan', 'ss', 'hysteria2', 'tuic']);
    for (const protocol of ['vless', 'vmess', 'trojan', 'ss', 'hysteria2', 'tuic']) {
      const mapped = coreProxyFromRow(
        row({ protocol, params: { method: 'aes-256-gcm' }, credential: 'uuid:password' }),
      );
      expect(mapped, protocol).not.toHaveProperty('reason');
    }
    expect(coreProxyFromRow(row({ protocol: 'socks5' }))).toEqual({
      reason: 'protocol socks5 is not supported by the egress core',
    });
    expect(coreProxyFromRow(row({ protocol: 'http' }))).toEqual({
      reason: 'protocol http is not supported by the egress core',
    });
  });

  it('reports the missing required field of each protocol', () => {
    expect(coreProxyFromRow(row({ protocol: 'tuic', credential: 'no-colon' }))).toEqual({
      reason: 'tuic credential is not uuid:password',
    });
    expect(coreProxyFromRow(row({ protocol: 'ss', params: null, credential: 'p' }))).toEqual({
      reason: 'ss node has no cipher',
    });
    expect(coreProxyFromRow(row({ protocol: 'trojan', credential: null }))).toEqual({
      reason: 'trojan node has no password',
    });
    expect(coreProxyFromRow(row({ protocol: 'hysteria2', credential: null }))).toEqual({
      reason: 'hysteria2 node has no password',
    });
    expect(coreProxyFromRow(row({ protocol: 'vmess', credential: null }))).toEqual({
      reason: 'vmess node has no uuid',
    });
  });
});
