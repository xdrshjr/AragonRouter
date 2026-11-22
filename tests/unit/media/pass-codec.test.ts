import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  PASS_MAX_LENGTH,
  PASS_PREFIX,
  isPassCredential,
  mintCapabilityPass,
  verifyCapabilityPass,
} from '@/lib/media/pass';
import { containsSecret } from '@/lib/agent/secrets';
import { prepareTestEnv, TEST_ENCRYPTION_KEY } from '../test-helpers';

const NOW = 1_800_000_000_000;
const KEY = 'a1b2c3d4e5f60718293a4b5c6d7e8f90';

beforeEach(() => prepareTestEnv());
afterEach(() => {
  process.env.ENCRYPTION_KEY = TEST_ENCRYPTION_KEY;
});

function mint(overrides: Partial<Parameters<typeof mintCapabilityPass>[0]> = {}): string {
  return mintCapabilityPass({ keyId: KEY, capabilities: ['ai_image'], ttlSec: 1200, now: NOW, ...overrides });
}

function flip(text: string, index: number): string {
  const char = text[index] === 'A' ? 'B' : 'A';
  return `${text.slice(0, index)}${char}${text.slice(index + 1)}`;
}

describe('capability pass codec (spec CA 5.9)', () => {
  it('round-trips the key id, the capabilities and the expiry', () => {
    const pass = mint({ capabilities: ['ai_image', 'tts', 'ai_image'] });
    const claims = verifyCapabilityPass(pass, NOW);
    expect(claims).toEqual({ keyId: KEY, caps: ['ai_image', 'tts'], expiresAtSec: NOW / 1000 + 1200 });
    expect(isPassCredential(pass)).toBe(true);
    expect(containsSecret(pass)).toBe(true);
    expect(pass.startsWith(PASS_PREFIX)).toBe(true);
  });

  it('stays well under the length limit and carries neither a user id nor the key secret', () => {
    const pass = mint({ capabilities: ['ai_image', 'ai_video', 'tts', 'image_search', 'video_search', 'audio_search'] });
    expect(pass.length).toBeLessThan(PASS_MAX_LENGTH);
    const payload = Buffer.from(pass.split('.')[1] ?? '', 'base64url').toString('utf8');
    expect(Object.keys(JSON.parse(payload)).sort()).toEqual(['c', 'e', 'k', 'v']);
  });

  it('rejects a flipped byte anywhere in the payload or the tag', () => {
    const pass = mint();
    const [, payload = '', tag = ''] = pass.split('.');
    const start = PASS_PREFIX.length;
    for (const index of [start, start + 5, start + payload.length - 1, start + payload.length + 1, pass.length - 1]) {
      expect(verifyCapabilityPass(flip(pass, index), NOW)).toBeNull();
    }
    expect(tag.length).toBeGreaterThan(30);
  });

  it('rejects an expired pass, with five seconds of clock skew tolerated', () => {
    const pass = mint({ ttlSec: 300 });
    expect(verifyCapabilityPass(pass, NOW + 300_000 + 4000)).not.toBeNull();
    expect(verifyCapabilityPass(pass, NOW + 300_000 + 6000)).toBeNull();
  });

  it('clamps the lifetime to between 5 minutes and 1 hour', () => {
    expect(verifyCapabilityPass(mint({ ttlSec: 1 }), NOW)?.expiresAtSec).toBe(NOW / 1000 + 300);
    expect(verifyCapabilityPass(mint({ ttlSec: 999_999 }), NOW)?.expiresAtSec).toBe(NOW / 1000 + 3600);
  });

  it('rejects a pass whose lifetime is longer than a mint could ever produce', () => {
    const pass = mint({ ttlSec: 3600 });
    expect(verifyCapabilityPass(pass, NOW - 120_000)).toBeNull();
  });

  it('rejects wrong prefixes, extra segments, oversize input and garbage', () => {
    const pass = mint();
    expect(verifyCapabilityPass(pass.replace('arp1.', 'arp2.'), NOW)).toBeNull();
    expect(verifyCapabilityPass(`${pass}.x`, NOW)).toBeNull();
    expect(verifyCapabilityPass(`${PASS_PREFIX}${'a'.repeat(PASS_MAX_LENGTH)}`, NOW)).toBeNull();
    expect(verifyCapabilityPass('arp1.', NOW)).toBeNull();
    expect(verifyCapabilityPass('ar-0123456789abcdef0123', NOW)).toBeNull();
  });

  it('is bound to the server key: another ENCRYPTION_KEY invalidates every pass', () => {
    const pass = mint();
    process.env.ENCRYPTION_KEY = 'fedcba9876543210'.repeat(4);
    expect(verifyCapabilityPass(pass, NOW)).toBeNull();
  });

  it('refuses to mint without a key id or without capabilities', () => {
    expect(() => mint({ keyId: '' })).toThrow();
    expect(() => mint({ capabilities: [] })).toThrow();
  });
});
