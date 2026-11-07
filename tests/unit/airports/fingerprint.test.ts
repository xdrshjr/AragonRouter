import { describe, expect, it } from 'vitest';
import { nodeFingerprint } from '@/lib/egress/subscribe/fingerprint';
import type { ParsedNode } from '@/lib/egress/subscribe/node-shape';

/**
 * The endpoint fingerprint is what makes two subscription lines "the same node".
 *
 * The rule under test: everything that changes *where a connection goes* is part of it,
 * and the display name never is - real subscriptions rename one endpoint into fifteen
 * names as traffic counters move, and including the name would hammer that single
 * machine fifteen times per rotation.
 */
function node(overrides: Partial<ParsedNode> = {}): ParsedNode {
  return {
    name: 'HK-01',
    protocol: 'vless',
    server: 'hk.example-airport.invalid',
    port: 443,
    credential: '11111111-2222-4333-8444-555555555555',
    transport: 'tcp',
    security: 'reality',
    sni: 'www.example.invalid',
    params: { pbk: 'public-key', sid: 'short-id' },
    informational: false,
    ...overrides,
  };
}

describe('nodeFingerprint', () => {
  it('gives the same fingerprint to one endpoint under different names', () => {
    const clean = nodeFingerprint(node({ name: 'HK-01' }));
    const renamed = nodeFingerprint(node({ name: '剩余流量：364.71 GB', informational: true }));
    const other = nodeFingerprint(node({ name: 'HK-Premium-02' }));
    expect(renamed).toBe(clean);
    expect(other).toBe(clean);
    expect(clean).toMatch(/^[0-9a-f]{64}$/);
  });

  it('changes the fingerprint when the endpoint, the credential or a param changes', () => {
    const base = nodeFingerprint(node());
    expect(nodeFingerprint(node({ port: 8443 }))).not.toBe(base);
    expect(nodeFingerprint(node({ server: 'jp.example-airport.invalid' }))).not.toBe(base);
    expect(nodeFingerprint(node({ credential: 'another-uuid' }))).not.toBe(base);
    expect(nodeFingerprint(node({ params: { pbk: 'public-key', sid: 'other-short-id' } }))).not.toBe(base);
    expect(nodeFingerprint(node({ params: { pbk: 'public-key' } }))).not.toBe(base);
    expect(nodeFingerprint(node({ protocol: 'trojan' }))).not.toBe(base);
    expect(nodeFingerprint(node({ transport: 'ws' }))).not.toBe(base);
    expect(nodeFingerprint(node({ security: 'tls' }))).not.toBe(base);
    expect(nodeFingerprint(node({ sni: 'other.example.invalid' }))).not.toBe(base);
  });

  it('ignores the order the params were written in', () => {
    const a = nodeFingerprint(node({ params: { pbk: 'p', sid: 's', fp: 'chrome', flow: 'xtls' } }));
    const b = nodeFingerprint(node({ params: { flow: 'xtls', fp: 'chrome', sid: 's', pbk: 'p' } }));
    expect(a).toBe(b);
  });

  it('is case-insensitive about the host but not about the parameters', () => {
    expect(nodeFingerprint(node({ server: 'HK.Example-Airport.invalid' }))).toBe(
      nodeFingerprint(node({ server: 'hk.example-airport.invalid' })),
    );
    expect(nodeFingerprint(node({ params: { Pbk: 'p' } }))).not.toBe(
      nodeFingerprint(node({ params: { pbk: 'p' } })),
    );
  });

  it('drops purely cosmetic params (ps / name / remarks / group)', () => {
    const base = nodeFingerprint(node({ params: { type: 'ws' } }));
    expect(nodeFingerprint(node({ params: { type: 'ws', ps: 'display name' } }))).toBe(base);
    expect(nodeFingerprint(node({ params: { type: 'ws', name: 'x', remarks: 'y' } }))).toBe(base);
    expect(nodeFingerprint(node({ params: { type: 'ws', group: 'g' } }))).toBe(base);
    expect(nodeFingerprint(node({ params: { type: 'grpc' } }))).not.toBe(base);
  });

  it('treats a missing credential and an empty one the same', () => {
    expect(nodeFingerprint(node({ credential: null }))).toBe(nodeFingerprint(node({ credential: '' })));
  });
});
