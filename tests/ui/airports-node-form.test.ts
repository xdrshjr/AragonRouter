/**
 * C-EGRESS acceptance: the node form mirrors the server's own rules.
 *
 * The console may not import `src/lib/egress/**`, so the parser and the validators are a
 * transcription of the kernel's rules. These cases exist to keep that transcription honest:
 * a link this parser accepts must be a link the server accepts too, which is why the
 * protocol list has no aliases, the port range is 1..65535 and the name fallback matches.
 */

import { describe, expect, it } from 'vitest';
import {
  DEFAULT_NODE_PROTOCOL, NODE_NAME_MAX_LENGTH, NODE_PORT_MAX, NODE_PORT_MIN, PARAM_WHITELIST,
  buildCreateNodeInput, buildUpdateNodeInput, emptyNodeForm, endpointOf, hasNodeEditChanges,
  hasNodeFormErrors, isPortInRange, nameFallback, nodeToEditValues, parseHostPort, parseNodeUri,
  validateHost, validateHostPort, validateNodeForm, validatePort, whitelistedParams,
} from '@/components/console/airports/node-form';
import type { AirportNodePublic } from '@/components/console/types';

function node(overrides: Partial<AirportNodePublic> = {}): AirportNodePublic {
  return {
    id: 'node-1',
    airportId: 'airport-1',
    airportName: 'HK-Premium',
    name: 'HK-01',
    groupName: null,
    protocol: 'vless',
    server: '3.0.181.100',
    port: 50284,
    transport: null,
    security: 'reality',
    sni: 'www.example.com',
    credentialHint: '••••abcd',
    params: null,
    coreName: 'hk-01',
    engine: 'core',
    source: 'subscription',
    enabled: true,
    position: 0,
    health: 'ok',
    consecutiveFailures: 0,
    cooldownUntil: null,
    lastLatencyMs: null,
    lastCheckedAt: null,
    lastOkAt: null,
    lastError: null,
    missingSince: null,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    ...overrides,
  };
}

describe('host:port mirrors the server', () => {
  it('accepts a domain, an IPv4 and a bracketed IPv6', () => {
    expect(parseHostPort('a6.mhlnf.cn:41391')).toEqual({ host: 'a6.mhlnf.cn', port: 41391 });
    expect(parseHostPort('3.0.181.100:443')).toEqual({ host: '3.0.181.100', port: 443 });
    expect(parseHostPort('[2001:db8::1]:8443')).toEqual({ host: '2001:db8::1', port: 8443 });
  });

  it('refuses everything the server would refuse', () => {
    for (const value of ['', '   ', 'host', 'host:', ':443', 'host:0', 'host:65536',
      'host:abc', 'host:1.5', 'host:443/path', 'host 1:443', '::1:443']) {
      expect(parseHostPort(value), value).toBeNull();
    }
    expect(NODE_PORT_MIN).toBe(1);
    expect(NODE_PORT_MAX).toBe(65535);
    expect(isPortInRange(0)).toBe(false);
    expect(isPortInRange(65535)).toBe(true);
    expect(isPortInRange(65536)).toBe(false);
  });

  it('reports one message per broken field', () => {
    expect(validateHostPort('')).toContain('host:port');
    expect(validateHostPort('host:99999')).toContain('1 and 65535');
    expect(validateHost('')).toContain('Enter the host');
    expect(validateHost('host:443')).toContain('must not contain');
    expect(validateHost('x'.repeat(254))).toContain('253');
    expect(validateHost('ok.example')).toBeNull();
    expect(validatePort('0')).toContain('1 and 65535');
    expect(validatePort('4 4')).toContain('whole number');
    expect(validatePort('443')).toBeNull();
  });

  it('validates the whole form and builds a payload the server accepts', () => {
    const values = {
      ...emptyNodeForm(),
      name: '  HK-01 ',
      protocol: 'socks5' as const,
      server: ' 1.2.3.4 ',
      port: '1080',
      credential: ' user:pass ',
      sni: ' ',
      transport: '',
      security: '',
      params: { sni: 'example.com', evil: 'x' },
    };
    expect(hasNodeFormErrors(validateNodeForm(values))).toBe(false);
    expect(endpointOf(values)).toBe('1.2.3.4:1080');
    const payload = buildCreateNodeInput(values);
    expect(payload).toEqual({
      name: 'HK-01',
      protocol: 'socks5',
      server: '1.2.3.4',
      port: 1080,
      credential: 'user:pass',
      params: { sni: 'example.com' },
      transport: null,
      security: null,
      sni: null,
      enabled: true,
    });
    // A parameter outside the whitelist never reaches the server.
    expect(Object.keys(payload.params ?? {})).toEqual(['sni']);
    expect(whitelistedParams({ unknown: 'x' })).toEqual({});
    expect(PARAM_WHITELIST).toContain('pbk');
  });

  it('blanks an incomplete form instead of sending nonsense', () => {
    const errors = validateNodeForm({ ...emptyNodeForm(), name: '', server: '', port: '0' });
    expect(errors.name).not.toBeNull();
    expect(errors.server).not.toBeNull();
    expect(errors.port).not.toBeNull();
    expect(hasNodeFormErrors(errors)).toBe(true);
    expect(
      validateNodeForm({ ...emptyNodeForm(), name: 'x'.repeat(NODE_NAME_MAX_LENGTH + 1) }).name,
    ).toContain('at most');
    expect(DEFAULT_NODE_PROTOCOL).toBe('vless');
  });
});

describe('a pasted share link fills the form', () => {
  it('parses a vless reality link with its parameters and its name', () => {
    const parsed = parseNodeUri(
      'vless://0a1b2c3d-0000-1111-2222-333344445555@3.0.181.100:50284' +
        '?encryption=none&security=reality&sni=www.microsoft.com&fp=chrome' +
        '&pbk=PUBLICKEY&sid=abcd&flow=xtls-rprx-vision&type=tcp#HK-01',
    );
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.node).toMatchObject({
      name: 'HK-01',
      protocol: 'vless',
      server: '3.0.181.100',
      port: 50284,
      credential: '0a1b2c3d-0000-1111-2222-333344445555',
      sni: 'www.microsoft.com',
      transport: 'tcp',
      security: 'reality',
    });
    expect(parsed.node.params).toEqual({
      sni: 'www.microsoft.com',
      fp: 'chrome',
      pbk: 'PUBLICKEY',
      sid: 'abcd',
      flow: 'xtls-rprx-vision',
      type: 'tcp',
      security: 'reality',
    });
  });

  it('falls back to a name when the link carries no fragment', () => {
    const parsed = parseNodeUri('trojan://secret@a6.mhlnf.cn:41391?sni=a6.mhlnf.cn');
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.node.name).toBe('trojan a6.mhlnf.cn:41391');
    expect(nameFallback('tuic', 'example.com', 443)).toBe('tuic example.com:443');
  });

  it('decodes a vmess payload and a shadowsocks userinfo', () => {
    const payload = Buffer.from(
      JSON.stringify({ add: '45.32.11.7', port: '443', id: 'uuid-1', ps: 'JP-02', net: 'ws', tls: 'tls' }),
    ).toString('base64');
    const vmess = parseNodeUri(`vmess://${payload}`);
    expect(vmess.ok).toBe(true);
    if (!vmess.ok) return;
    expect(vmess.node).toMatchObject({
      name: 'JP-02',
      server: '45.32.11.7',
      port: 443,
      credential: 'uuid-1',
      transport: 'ws',
      security: 'tls',
    });

    const ss = parseNodeUri(`ss://${Buffer.from('aes-256-gcm:hunter2').toString('base64')}@1.2.3.4:8388#SS-1`);
    expect(ss.ok).toBe(true);
    if (!ss.ok) return;
    expect(ss.node.credential).toBe('aes-256-gcm:hunter2');
    expect(ss.node.name).toBe('SS-1');
  });

  it('refuses what the server refuses, and says why', () => {
    const cases: { input: string; message: string }[] = [
      { input: '', message: 'Paste a share link first.' },
      { input: 'not-a-link', message: 'protocol://' },
      { input: 'wireguard://key@host:443', message: 'not one of the supported protocols' },
      { input: 'vless://uuid@host:0', message: 'host:port' },
      { input: 'vless://uuid@host', message: 'host:port' },
      { input: 'vmess://bm90LWpzb24=', message: 'JSON' },
      { input: 'vmess://eyJhZGQiOiIiLCJwb3J0IjowfQ==', message: 'address or port' },
    ];
    for (const entry of cases) {
      const parsed = parseNodeUri(entry.input);
      expect(parsed.ok, entry.input).toBe(false);
      if (parsed.ok) continue;
      expect(parsed.error, entry.input).toContain(entry.message);
    }
  });

  it('does not grow laxer than the published protocol list', () => {
    for (const scheme of ['vless', 'vmess', 'trojan', 'ss', 'hysteria2', 'tuic', 'socks5', 'http']) {
      const parsed = parseNodeUri(`${scheme}://cred@host.example:8443#${scheme}`);
      expect(parsed.ok, scheme).toBe(true);
    }
    for (const scheme of ['shadowsocks', 'hy2', 'socks', 'https', 'wireguard', 'anytls']) {
      expect(parseNodeUri(`${scheme}://cred@host.example:8443`).ok, scheme).toBe(false);
    }
  });
});

describe('the detail dialog writes only what it owns', () => {
  it('seeds the editable values from the node', () => {
    expect(nodeToEditValues(node())).toEqual({ name: 'HK-01', enabled: true, note: '' });
  });

  it('sends only the fields that changed', () => {
    const current = node();
    expect(buildUpdateNodeInput({ name: 'HK-01', enabled: true, note: '' }, current)).toEqual({});
    expect(buildUpdateNodeInput({ name: 'HK-02', enabled: true, note: '' }, current)).toEqual({
      name: 'HK-02',
    });
    expect(buildUpdateNodeInput({ name: 'HK-01', enabled: false, note: 'down' }, current)).toEqual({
      enabled: false,
      note: 'down',
    });
    expect(hasNodeEditChanges({ name: 'HK-01', enabled: true, note: '' }, current)).toBe(false);
    expect(hasNodeEditChanges({ name: 'HK-01', enabled: true, note: 'x' }, current)).toBe(true);
  });
});
