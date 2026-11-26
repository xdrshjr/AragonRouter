import { describe, expect, it } from 'vitest';
import {
  GATEWAY_CLIENT_KINDS,
  GATEWAY_CLIENT_PATHS,
  buildGatewayBaseUrls,
  isPrivateGatewayOrigin,
  normalizeGatewayOrigin,
  resolveGatewayOriginFromHeaders,
} from '@/shared/gateway-origin/pure';

/**
 * The unit half of the gateway base-URL feature (spec §6.1, AC-1 - AC-6 and AC-21).
 *
 * Every case here is a pure function call: no DOM, no network, no database. The one
 * assertion that carries the most weight is AC-1, because writing the Anthropic base
 * URL as `.../api/v1` would send every correctly-configured Anthropic client to a 404
 * that the user cannot diagnose from the gateway side.
 */

describe('buildGatewayBaseUrls (AC-1)', () => {
  it('splices the two SDK base URLs onto their own prefixes', () => {
    const urls = buildGatewayBaseUrls('https://r.test');
    expect(urls).not.toBeNull();
    expect(urls?.anthropic).toBe('https://r.test/api');
    expect(urls?.openai).toBe('https://r.test/api/v1');
    expect(urls?.origin).toBe('https://r.test');
  });

  it('gives the three complete endpoints, not base URLs', () => {
    const endpoints = buildGatewayBaseUrls('https://r.test')?.endpoints;
    expect(endpoints?.messages).toBe('https://r.test/api/v1/messages');
    expect(endpoints?.chatCompletions).toBe('https://r.test/api/v1/chat/completions');
    expect(endpoints?.models).toBe('https://r.test/api/v1/models');
  });

  it('keeps the prefix table and the assembled values in agreement', () => {
    const urls = buildGatewayBaseUrls('https://r.test');
    for (const kind of GATEWAY_CLIENT_KINDS) {
      expect(urls?.[kind], kind).toBe('https://r.test' + GATEWAY_CLIENT_PATHS[kind]);
    }
    expect(GATEWAY_CLIENT_KINDS).toEqual(['anthropic', 'openai']);
  });
});

describe('ports and IPv6 hosts (AC-2)', () => {
  it('keeps an explicit port on every derived value', () => {
    const urls = buildGatewayBaseUrls('http://localhost:3210');
    expect(urls?.anthropic).toBe('http://localhost:3210/api');
    expect(urls?.openai).toBe('http://localhost:3210/api/v1');
    expect(urls?.endpoints.messages).toBe('http://localhost:3210/api/v1/messages');
  });

  it('accepts bracketed IPv6 and keeps the brackets', () => {
    expect(buildGatewayBaseUrls('http://[::1]:3100')?.anthropic).toBe('http://[::1]:3100/api');
    expect(buildGatewayBaseUrls('https://[2001:db8::1]')?.openai)
      .toBe('https://[2001:db8::1]/api/v1');
  });
});

describe('invalid input answers null instead of throwing (AC-3)', () => {
  it.each([
    'javascript:alert(1)',
    'ftp://a.test',
    'https://u:p@a.test',
    'https://a.test/x',
    'https://a.test?x=1',
    'https://a.test#frag',
    '//a.test',
    '',
    null,
    undefined,
    123,
    {},
    'https://' + 'a'.repeat(600) + '.test',
  ])('rejects %s', (value) => {
    expect(() => normalizeGatewayOrigin(value)).not.toThrow();
    expect(normalizeGatewayOrigin(value)).toBeNull();
    expect(buildGatewayBaseUrls(value as string | null)).toBeNull();
  });

  it('rejects a hostless or schemeless string', () => {
    expect(normalizeGatewayOrigin('a.test')).toBeNull();
    expect(normalizeGatewayOrigin('https://')).toBeNull();
    expect(normalizeGatewayOrigin('https://a.test:')).toBeNull();
  });
});

describe('injection payloads are refused (AC-4)', () => {
  it.each([
    ['space', 'https://a.test /api'],
    ['newline', 'https://a.test\nX-Injected: 1'],
    ['backslash', 'https:\\a.test'],
    ['command substitution', 'https://a.test/$(whoami)'],
    ['backtick', 'https://a.test/`id`'],
    ['control character', 'https://a.test\u0007'],
    ['query injection', 'https://a.test/?next=http://evil.test'],
  ])('refuses a %s payload', (_label, value) => {
    expect(normalizeGatewayOrigin(value)).toBeNull();
  });
});

describe('header derivation (AC-5)', () => {
  it('prefers the forwarded pair', () => {
    expect(resolveGatewayOriginFromHeaders({
      forwardedProto: 'https',
      forwardedHost: 'a.test',
      host: 'internal:3100',
    })).toBe('https://a.test');
  });

  it('falls back to Host because the shipped vhost sets no X-Forwarded-Host', () => {
    expect(resolveGatewayOriginFromHeaders({
      forwardedProto: 'https',
      forwardedHost: null,
      host: 'r.test',
    })).toBe('https://r.test');
  });

  it('takes the first element of a comma-separated list', () => {
    expect(resolveGatewayOriginFromHeaders({
      forwardedProto: 'https, http',
      forwardedHost: 'a.test, b.test',
    })).toBe('https://a.test');
  });

  it('treats a missing proto as plain HTTP', () => {
    expect(resolveGatewayOriginFromHeaders({ host: 'localhost:3100' }))
      .toBe('http://localhost:3100');
  });

  it('answers null when no usable authority is present', () => {
    expect(resolveGatewayOriginFromHeaders({})).toBeNull();
    expect(resolveGatewayOriginFromHeaders({ forwardedProto: 'https' })).toBeNull();
    expect(resolveGatewayOriginFromHeaders({ forwardedProto: 'https', host: '   ' })).toBeNull();
  });

  it('refuses a non-http scheme and a Host carrying a payload', () => {
    expect(resolveGatewayOriginFromHeaders({ forwardedProto: 'gopher', host: 'a.test' }))
      .toBeNull();
    expect(resolveGatewayOriginFromHeaders({ forwardedProto: 'https', host: 'a.test/x' }))
      .toBeNull();
    expect(resolveGatewayOriginFromHeaders({ forwardedProto: 'https', host: 'a.test\r\nX: y' }))
      .toBeNull();
    expect(resolveGatewayOriginFromHeaders({ forwardedProto: 'https', host: 'u:p@a.test' }))
      .toBeNull();
  });
});

describe('purity (AC-6)', () => {
  it('answers the same value twice for the same input', () => {
    const first = buildGatewayBaseUrls('https://r.test');
    const second = buildGatewayBaseUrls('https://r.test');
    expect(first).toEqual(second);
    expect(normalizeGatewayOrigin('https://R.Test:443/')).toBe('https://r.test');
  });

  it('does not mutate its input or share a mutable return value', () => {
    const first = buildGatewayBaseUrls('https://r.test');
    const second = buildGatewayBaseUrls('https://r.test');
    expect(first).not.toBe(second);
    expect(first?.endpoints).not.toBe(second?.endpoints);
  });
});

describe('private network detection (AC-21)', () => {
  it.each([
    'http://localhost:3100',
    'http://127.0.0.1',
    'http://[::1]:3100',
    'http://10.0.0.5',
    'http://172.16.3.9',
    'http://172.31.255.254',
    'http://192.168.1.20:8080',
    'http://router.local',
  ])('flags %s as private', (origin) => {
    expect(isPrivateGatewayOrigin(origin)).toBe(true);
  });

  it.each([
    'https://router.example.com',
    'https://47.82.166.177',
    'http://172.32.0.1',
    'http://11.0.0.1',
  ])('does not flag %s', (origin) => {
    expect(isPrivateGatewayOrigin(origin)).toBe(false);
  });

  it('answers false rather than throwing on an invalid origin', () => {
    expect(isPrivateGatewayOrigin('not an origin')).toBe(false);
  });
});
