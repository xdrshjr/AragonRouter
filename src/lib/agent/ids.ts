import { randomBytes } from 'node:crypto';

const ALPHABET = 'abcdefghijklmnopqrstuvwxyz234567';

function suffix(length: number): string {
  const bytes = randomBytes(length);
  let out = '';
  for (let i = 0; i < length; i += 1) out += ALPHABET.charAt((bytes[i] ?? 0) % ALPHABET.length);
  return out;
}

export function newGeneId(): string {
  return `gn_${suffix(8)}`;
}

export function newGuidanceId(): string {
  return `og_${suffix(8)}`;
}

export function newMemoryId(): string {
  return `mem_${suffix(8)}`;
}

export function newRunId(): string {
  return `run_${suffix(10)}`;
}

export function newAuditId(): string {
  return `aud_${suffix(10)}`;
}
