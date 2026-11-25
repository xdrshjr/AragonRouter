import { randomBytes, createHash } from 'node:crypto';

const ALPHABET = 'abcdefghijklmnopqrstuvwxyz234567';

function suffix(length: number): string {
  const bytes = randomBytes(length);
  let out = '';
  for (let i = 0; i < length; i += 1) out += ALPHABET.charAt((bytes[i] ?? 0) % ALPHABET.length);
  return out;
}

/** Skill ids are prefixed so a log line or an envelope card says what kind of row it is. */
export function newId(prefix: 'sk' | 'skev' | 'sksh' | 'skimp' | 'skfe'): string {
  return `${prefix}_${suffix(8)}`;
}

/** A share link token: `arsk_<32 hex>`; only its sha256 is ever stored (spec SK 5.11). */
export function newShareToken(): { token: string; hash: string; hint: string } {
  const token = `arsk_${randomBytes(16).toString('hex')}`;
  return {
    token,
    hash: createHash('sha256').update(token).digest('hex'),
    hint: `arsk_…${token.slice(-4)}`,
  };
}

export function hashShareToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}
