import { beforeEach, describe, expect, it } from 'vitest';
import { open, seal } from '@/lib/crypto';
import { queryOne } from '@/lib/db';
import { createAirport, getAirport, listAirports, updateAirport } from '@/lib/egress/airports/crud';
import { redactUrlHint } from '@/lib/egress/airports/repository';
import { createNode, getNode, listNodes } from '@/lib/egress/nodes/crud';
import { redactSubscriptionUrl } from '@/lib/egress/subscribe/fetch';
import { syncAirport } from '@/lib/egress/subscribe/sync';
import type { SubscriptionTransport } from '@/lib/egress/subscribe/fetch';
import { prepareTestEnv } from '../test-helpers';

/**
 * AC-10: no read path of the airport feature exposes a ciphertext, a subscription token or
 * a node credential in plaintext - and `params_json` never contains a credential key at all,
 * because the parser whitelists what it keeps (§3.6.2 + §3.9 rule 2).
 */

const TOKEN = 'super-secret-token-value';
const SUB_TOKEN = 'sub-secret-value';
const NODE_CREDENTIAL = 'hk1-user:hk1-secret';

function collectStrings(value: unknown, into: string[] = []): string[] {
  if (typeof value === 'string') into.push(value);
  else if (Array.isArray(value)) for (const entry of value) collectStrings(entry, into);
  else if (value !== null && typeof value === 'object') {
    for (const [key, entry] of Object.entries(value)) {
      into.push(key);
      collectStrings(entry, into);
    }
  }
  return into;
}

describe('airport read paths never leak a secret', () => {
  beforeEach(() => {
    prepareTestEnv();
  });

  it('keeps the subscription token and the ciphertext out of every airport DTO', () => {
    const airport = createAirport({
      name: 'Alpha',
      subscriptionUrl: `https://sub.example.invalid/yuyunsvip?token=${TOKEN}`,
    });

    const serialized = JSON.stringify([
      getAirport(airport.id),
      listAirports(),
      updateAirport(airport.id, { autoSync: false }),
    ]);
    expect(serialized).not.toContain(TOKEN);
    expect(serialized).not.toContain('_enc');
    expect(serialized).not.toContain('subscription_url_enc');
    expect(airport.subscriptionUrlHint).toMatch(/redacted/i);
    // The ciphertext really is a ciphertext, not a copy with a nicer name.
    const row = queryOne<{ subscription_url_enc: string }>(
      'SELECT subscription_url_enc FROM airports WHERE id = ?',
      [airport.id],
    );
    expect(row?.subscription_url_enc).not.toContain(TOKEN);
    expect(open(row?.subscription_url_enc ?? '')).toContain(TOKEN);
  });

  it('keeps the node credential out of every node DTO', () => {
    const airport = createAirport({
      name: 'Alpha',
      subscriptionUrl: 'https://sub.example.invalid/link?token=fake',
    });
    const node = createNode({
      airportId: airport.id,
      raw: {
        name: 'HK-1',
        protocol: 'socks5',
        server: 'hk1.example.invalid',
        port: 1080,
        credential: NODE_CREDENTIAL,
      },
    });

    const serialized = JSON.stringify([node, getNode(node.id), listNodes({})]);
    expect(serialized).not.toContain(NODE_CREDENTIAL);
    expect(serialized).not.toContain('hk1-secret');
    expect(serialized).not.toContain('_enc');
    expect(serialized).not.toContain('credential_enc');
    expect(node.credentialHint).toBe('••••cret');

    const row = queryOne<{ credential_enc: string; credential_hint: string }>(
      'SELECT credential_enc, credential_hint FROM airport_nodes WHERE id = ?',
      [node.id],
    );
    expect(row?.credential_enc).not.toContain(NODE_CREDENTIAL);
    expect(open(row?.credential_enc ?? '')).toBe(NODE_CREDENTIAL);
    expect(row?.credential_hint).toBe('••••cret');
  });
});

describe('redactSubscriptionUrl / redactUrlHint', () => {
  beforeEach(() => {
    prepareTestEnv();
  });

  it('covers token=, sub= and a bare path', () => {
    const withToken = redactSubscriptionUrl(`https://sub.example.invalid/api?token=${TOKEN}`);
    expect(withToken).not.toContain(TOKEN);
    expect(withToken).toContain('%5Bredacted%5D');

    const withSub = redactSubscriptionUrl(`https://sub.example.invalid/api?sub=${SUB_TOKEN}&page=2`);
    expect(withSub).not.toContain(SUB_TOKEN);
    expect(withSub).toContain('page=2');

    const barePath = redactSubscriptionUrl('https://sub.example.invalid/plain/subscription');
    expect(barePath).toBe('https://sub.example.invalid/plain/subscription');

    // The stored hint uses its own implementation and must agree on all three shapes.
    expect(redactUrlHint(`https://sub.example.invalid/api?token=${TOKEN}`)).not.toContain(TOKEN);
    expect(redactUrlHint(`https://sub.example.invalid/api?sub=${SUB_TOKEN}`)).not.toContain(SUB_TOKEN);
    expect(redactUrlHint('https://sub.example.invalid/plain/subscription')).toBe(
      'https://sub.example.invalid/plain/subscription',
    );
    expect(redactUrlHint('[not a url]')).toBe('[redacted subscription url]');
  });

  it('stores the hint, never the URL, on the row', () => {
    const airport = createAirport({
      name: 'Alpha',
      subscriptionUrl: `https://sub.example.invalid/api?token=${TOKEN}`,
    });
    const row = queryOne<{ subscription_url_hint: string }>(
      'SELECT subscription_url_hint FROM airports WHERE id = ?',
      [airport.id],
    );
    expect(row?.subscription_url_hint).not.toContain(TOKEN);
    expect(row?.subscription_url_hint).toContain('sub.example.invalid');
    expect(collectStrings(getAirport(airport.id)).join('|')).not.toContain('_enc');
  });
});

describe('params_json never carries a credential', () => {
  beforeEach(() => {
    prepareTestEnv();
  });

  it('drops a password-shaped query key before it reaches the database', async () => {
    const airport = createAirport({
      name: 'Alpha',
      subscriptionUrl: 'https://sub.example.invalid/link?token=fake',
    });
    const line =
      'vless://11111111-2222-4333-8444-555555555555@hk.example.invalid:443' +
      '?type=ws&security=reality&pbk=public-key&sid=short-id&password=leaked-password&token=leaked-token#HK-1';
    const transport: SubscriptionTransport = async () => ({
      body: line,
      contentType: 'text/plain',
      userinfo: null,
      bytes: line.length,
      redirectLocation: null,
    });

    const report = await syncAirport({ airportId: airport.id, actor: 'admin', transport });
    expect(report.added).toBe(1);

    const row = queryOne<{ params_json: string | null; credential_hint: string | null }>(
      'SELECT params_json, credential_hint FROM airport_nodes WHERE airport_id = ?',
      [airport.id],
    );
    expect(row?.params_json).not.toBeNull();
    expect(row?.params_json).not.toContain('password');
    expect(row?.params_json).not.toContain('leaked-password');
    expect(row?.params_json).not.toContain('leaked-token');
    expect(JSON.parse(row?.params_json ?? '{}')).toMatchObject({
      type: 'ws',
      pbk: 'public-key',
      sid: 'short-id',
    });

    // The DTO of that node keeps the same promise.
    const listed = listNodes({ airportId: airport.id });
    expect(JSON.stringify(listed)).not.toContain('leaked-');
  });

  it('refuses params that are not an object, and drops unknown keys on a manual node', () => {
    const airport = createAirport({
      name: 'Alpha',
      subscriptionUrl: 'https://sub.example.invalid/link?token=fake',
    });
    expect(() =>
      createNode({
        airportId: airport.id,
        raw: {
          protocol: 'socks5',
          server: 'hk1.example.invalid',
          port: 1080,
          params: ['not', 'an', 'object'],
        },
      }),
    ).toThrow(/params must be an object/);

    const node = createNode({
      airportId: airport.id,
      raw: {
        protocol: 'socks5',
        server: 'hk2.example.invalid',
        port: 1080,
        params: { allowInsecure: true, password: 'should-be-dropped', token: 'nope' },
      },
    });
    expect(node.params).toEqual({ allowInsecure: 'true' });
    expect(JSON.stringify(node)).not.toContain('should-be-dropped');
  });
});
