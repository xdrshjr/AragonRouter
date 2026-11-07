import { describe, expect, it } from 'vitest';
import {
  AIRPORT_PARAM_KEYS,
  decodeBase64Loose,
  filterParams,
  parseShareLink,
  parseSubscription,
  splitHostPort,
} from '@/lib/egress/subscribe/parse';
import { isInformationalName, normalizeNodeName } from '@/lib/egress/subscribe/node-shape';
import {
  APPENDIX_A_BASE64,
  APPENDIX_A_BODY,
  CLASH_YAML_BODY,
  FAKE_REALITY_PUBLIC_KEY,
  FAKE_REALITY_SHORT_ID,
  FAKE_UUID,
  hysteria2Line,
  httpLine,
  shadowsocksLine,
  socks5Line,
  trojanLine,
  tuicLine,
  vlessLine,
  vmessLine,
} from './fixtures/appendix-a';

/**
 * Subscription parsing: three body shapes, six link protocols, and the two rules the
 * real sample forced on the code (informational names are *marked*, the query string is
 * whitelisted). Nothing here throws on bad input.
 */
describe('parseSubscription body shapes', () => {
  it('parses a plain link list and reports format "links"', () => {
    const report = parseSubscription(APPENDIX_A_BODY);
    expect(report.format).toBe('links');
    expect(report.skipped).toEqual([]);
    expect(report.nodes).toHaveLength(14);
    expect(report.nodes.map((node) => node.protocol)).toEqual([
      'vless',
      'vless',
      'vless',
      'vless',
      'hysteria2',
      'hysteria2',
      'hysteria2',
      'hysteria2',
      'trojan',
      'ss',
      'vmess',
      'tuic',
      'socks5',
      'http',
    ]);
  });

  it('parses a whole base64 body into exactly the same nodes', () => {
    const plain = parseSubscription(APPENDIX_A_BODY);
    const wrapped = parseSubscription(APPENDIX_A_BASE64);
    expect(wrapped.format).toBe('base64-links');
    expect(wrapped.nodes).toEqual(plain.nodes);
    expect(wrapped.skipped).toEqual([]);
  });

  it('parses a Clash YAML proxies block and reports the unmappable types', () => {
    const report = parseSubscription(CLASH_YAML_BODY);
    expect(report.format).toBe('clash-yaml');
    expect(report.nodes.map((node) => node.protocol)).toEqual(['vless', 'ss']);
    const [vless, ss] = report.nodes;
    expect(vless).toMatchObject({
      name: 'HK-Reality',
      server: 'hk.example-airport.invalid',
      port: 443,
      credential: FAKE_UUID,
      transport: 'tcp',
      security: 'reality',
      sni: 'hk.example-airport.invalid',
    });
    expect(vless?.params).toMatchObject({
      pbk: FAKE_REALITY_PUBLIC_KEY,
      sid: FAKE_REALITY_SHORT_ID,
      flow: 'xtls-rprx-vision',
      fp: 'chrome',
    });
    expect(ss).toMatchObject({ name: 'SS-01', credential: 'ss-fake-pass' });
    expect(ss?.params).toMatchObject({ method: 'aes-256-gcm' });
    expect(report.skipped).toHaveLength(1);
    expect(report.skipped[0]?.reason).toMatch(/unsupported clash proxy type "wireguard"/);
  });

  it('reports an unreadable Clash proxies block instead of an empty node list', () => {
    const report = parseSubscription('proxies:\nmixed-port: 7890\n');
    expect(report.format).toBe('clash-yaml-unsupported');
    expect(report.nodes).toEqual([]);
    expect(report.skipped[0]?.reason).toBe('clash proxies block is empty');
  });

  it('answers one skipped entry for an empty or unrecognized body', () => {
    expect(parseSubscription('   ').skipped[0]?.reason).toBe('subscription body is empty');
    const junk = parseSubscription('this is not a subscription');
    expect(junk.nodes).toEqual([]);
    expect(junk.skipped[0]?.reason).toBe('unrecognized subscription format');
  });
});

describe('share link field mapping', () => {
  it('maps every supported scheme onto the node shape', () => {
    const vless = parseShareLink(vlessLine(0));
    expect(vless).toMatchObject({
      protocol: 'vless',
      server: '3.0.181.100',
      port: 50_284,
      credential: FAKE_UUID,
      transport: 'tcp',
      security: 'reality',
      sni: 'www.tue.nl',
      informational: false,
    });
    expect(vless).not.toHaveProperty('reason');

    const trojan = parseShareLink(trojanLine());
    expect(trojan).toMatchObject({
      protocol: 'trojan',
      credential: 'trojan-fake-pass',
      transport: 'ws',
      security: 'tls',
      sni: 'trojan.example-airport.invalid',
    });

    const ss = parseShareLink(shadowsocksLine());
    expect(ss).toMatchObject({ protocol: 'ss', credential: 'ss-fake-pass', port: 8388 });
    expect(ss).not.toHaveProperty('reason');

    const vmess = parseShareLink(vmessLine());
    expect(vmess).toMatchObject({
      protocol: 'vmess',
      server: 'vmess.example-airport.invalid',
      port: 443,
      credential: FAKE_UUID,
      transport: 'ws',
      security: 'tls',
      sni: 'vmess.example-airport.invalid',
    });

    const tuic = parseShareLink(tuicLine());
    expect(tuic).toMatchObject({
      protocol: 'tuic',
      credential: `${FAKE_UUID}:tuic-fake-pass`,
      server: 'tuic.example-airport.invalid',
    });

    const socks = parseShareLink(socks5Line());
    expect(socks).toMatchObject({ protocol: 'socks5', credential: 'socks-user:socks-pass' });

    const http = parseShareLink(httpLine());
    expect(http).toMatchObject({ protocol: 'http', credential: 'http-user:http-pass' });
  });

  it('keeps hysteria2 sni and insecure', () => {
    const node = parseShareLink(hysteria2Line('HK-hysteria2-01'));
    expect(node).toMatchObject({
      protocol: 'hysteria2',
      server: 'a6.example-airport.invalid',
      port: 41_391,
      sni: 'www.bing.com',
      name: 'HK-hysteria2-01',
      informational: false,
    });
    expect(node).not.toHaveProperty('reason');
    if ('reason' in node) throw new Error('expected a node');
    expect(node.params).toEqual({ sni: 'www.bing.com', insecure: '1' });
  });

  it('keeps the vless reality set: pbk / sid / fp / flow', () => {
    const node = parseShareLink(vlessLine(3));
    if ('reason' in node) throw new Error('expected a node');
    expect(node.params).toMatchObject({
      pbk: FAKE_REALITY_PUBLIC_KEY,
      sid: FAKE_REALITY_SHORT_ID,
      fp: 'chrome',
      flow: 'xtls-rprx-vision',
      security: 'reality',
      type: 'tcp',
      mode: 'multi',
      encryption: 'none',
      spx: '/',
    });
    expect(node.name).toBe('🇭🇰HK-03');
  });

  it('marks informational pseudo-nodes instead of failing on them', () => {
    expect(isInformationalName('剩余流量：364.71 GB')).toBe(true);
    expect(isInformationalName('套餐到期：2026-05-01')).toBe(true);
    expect(isInformationalName('expires in 3 days')).toBe(true);
    expect(isInformationalName('HK-01')).toBe(false);

    const report = parseSubscription(APPENDIX_A_BODY);
    const banners = report.nodes.filter((node) => node.informational);
    expect(banners).toHaveLength(3);
    expect(banners.every((node) => node.protocol === 'hysteria2')).toBe(true);
    // The same endpoint appears four times: deduplication is the sync's job, not the parser's.
    const hysteria = report.nodes.filter((node) => node.protocol === 'hysteria2');
    expect(hysteria).toHaveLength(4);
  });

  it('falls back to a generated name and clips a 120-character label', () => {
    expect(normalizeNodeName(null, 'vmess', 'h.example.invalid', 443)).toBe(
      'vmess-h.example.invalid:443',
    );
    expect(normalizeNodeName('   ', 'ss', 'h', 1)).toBe('ss-h:1');
    expect(normalizeNodeName('x'.repeat(400), 'ss', 'h', 1)).toHaveLength(120);
    const vmessName = parseSubscription(vmessLine()).nodes[0];
    // `ps` is deliberately not the node name: the link's own label is the source of truth.
    expect(vmessName?.name).toBe('vmess-vmess.example-airport.invalid:443');
  });
});

describe('bad input never throws', () => {
  it('collects an unreadable line in skipped with its reason', () => {
    const broken = [
      'vless://@h.example.invalid:443',
      'vless://11111111-2222-4333-8444-555555555555@h.example.invalid',
      'vmess://!!!not-base64!!!',
      'ftp://h.example.invalid:21',
    ];
    // The per-line reason is what `parseShareLink` reports ...
    expect(
      broken.map((line) => {
        const parsed = parseShareLink(line);
        return 'reason' in parsed ? parsed.reason : 'no reason';
      }),
    ).toEqual([
      'vless link carries no credential',
      'vless link has no usable host:port',
      'vmess payload is not valid JSON',
      'unsupported link scheme',
    ]);
    // ... while a body that parses nothing collapses into one actionable entry, so the
    // sync can answer 400 "unrecognized format" instead of "0 nodes".
    const report = parseSubscription([...broken, '', '# a comment line is not news'].join('\n'));
    expect(report.nodes).toEqual([]);
    expect(report.skipped).toHaveLength(1);
    expect(report.skipped[0]?.reason).toBe('unrecognized subscription format');
    expect(report.skipped[0]?.line.length).toBeLessThanOrEqual(120);
  });

  it('skips only the broken line of a mixed body', () => {
    const report = parseSubscription([socks5Line(), 'garbage', httpLine()].join('\n'));
    expect(report.nodes).toHaveLength(2);
    expect(report.skipped).toEqual([{ line: 'garbage', reason: 'unsupported link scheme' }]);
  });

  it('returns null for unreadable base64 and for a host without a port', () => {
    expect(decodeBase64Loose('')).toBeNull();
    expect(decodeBase64Loose('!!!')).toBeNull();
    expect(decodeBase64Loose('aGVsbG8')).toBe('hello');
    expect(splitHostPort('h.example.invalid')).toBeNull();
    expect(splitHostPort('h.example.invalid:0')).toBeNull();
    expect(splitHostPort('[::1]:1080')).toEqual({ server: '::1', port: 1080 });
    expect(splitHostPort('h.example.invalid:65_536'.replace('_', ''))).toBeNull();
  });
});

describe('query whitelist', () => {
  it('keeps whitelisted keys and counts the rest as dropped', () => {
    const search = new URLSearchParams('type=ws&sni=a.example&token=super-secret&password=nope');
    const { params, dropped } = filterParams(search);
    expect(params).toEqual({ type: 'ws', sni: 'a.example' });
    expect(dropped).toBe(2);
    expect(AIRPORT_PARAM_KEYS).toContain('allowInsecure');
    expect(AIRPORT_PARAM_KEYS).not.toContain('token');
    expect(AIRPORT_PARAM_KEYS).not.toContain('password');
  });

  it('drops a credential-shaped key and never records its value anywhere', () => {
    const line =
      `vless://${FAKE_UUID}@h.example.invalid:443` +
      '?type=ws&token=super-secret-token&password=also-secret#Node';
    const report = parseSubscription(line);
    expect(report.nodes).toHaveLength(1);
    const [node] = report.nodes;
    expect(node?.params).toEqual({ type: 'ws' });
    expect(Object.keys(node?.params ?? {})).not.toContain('token');
    const serialized = JSON.stringify(report);
    expect(serialized).not.toContain('super-secret-token');
    expect(serialized).not.toContain('also-secret');
  });
});

describe('appendix A sample snapshot', () => {
  it('parses the measured sample into a stable report', () => {
    expect(parseSubscription(APPENDIX_A_BODY)).toMatchSnapshot();
  });
});
