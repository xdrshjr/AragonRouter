import { tokenize } from '@/lib/agent/gene/tokenize';

export const VEC_DIM = 256;

/** FNV-1a, 32 bit. */
export function fnv1a(text: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash >>> 0;
}

/** Signed feature hashing into 256 dimensions, L2-normalised. */
export function embed(text: string): Float32Array {
  const vec = new Float32Array(VEC_DIM);
  for (const token of tokenize(text)) {
    const hash = fnv1a(token);
    const sign = (hash >>> 16) & 1 ? -1 : 1;
    const slot = hash % VEC_DIM;
    vec[slot] = (vec[slot] ?? 0) + sign;
  }
  let norm = 0;
  for (const value of vec) norm += value * value;
  if (norm === 0) return vec;
  const scale = 1 / Math.sqrt(norm);
  for (let i = 0; i < VEC_DIM; i += 1) vec[i] = (vec[i] ?? 0) * scale;
  return vec;
}

/** int8-quantised base64 form stored in the `vec` column (derived data, rebuildable). */
export function encodeVec(vec: Float32Array): string {
  const bytes = new Int8Array(VEC_DIM);
  for (let i = 0; i < VEC_DIM; i += 1) {
    bytes[i] = Math.max(-127, Math.min(127, Math.round((vec[i] ?? 0) * 127)));
  }
  return Buffer.from(bytes.buffer).toString('base64');
}

export function decodeVec(encoded: string | null): Float32Array | null {
  if (!encoded) return null;
  const raw = Buffer.from(encoded, 'base64');
  if (raw.length !== VEC_DIM) return null;
  const bytes = new Int8Array(raw.buffer, raw.byteOffset, VEC_DIM);
  const vec = new Float32Array(VEC_DIM);
  for (let i = 0; i < VEC_DIM; i += 1) vec[i] = (bytes[i] ?? 0) / 127;
  return vec;
}

/** Cosine of two (near-)unit vectors; 0 when either is empty. */
export function cosine(a: Float32Array, b: Float32Array): number {
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < VEC_DIM; i += 1) {
    const x = a[i] ?? 0;
    const y = b[i] ?? 0;
    dot += x * y;
    na += x * x;
    nb += y * y;
  }
  return na === 0 || nb === 0 ? 0 : dot / Math.sqrt(na * nb);
}
