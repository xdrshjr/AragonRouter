/**
 * Shared fixtures of the adapter tests. Not a test file itself (no `.test.` in the name),
 * so vitest does not collect it.
 */

import type {
  AdapterContext,
  AdapterResponse,
  BuiltRequest,
} from '@/lib/media/adapters/types';

export const NOW = 1_700_000_000_000;
export const SECRET = 'sk-test-secret-0123456789';

export function makeContext(overrides: Partial<AdapterContext> = {}): AdapterContext {
  return { now: NOW, secret: SECRET, params: {}, ...overrides };
}

export function jsonResponse(body: unknown, status = 200): AdapterResponse {
  return { status, headers: {}, body: JSON.stringify(body) };
}

export function textResponse(body: string, status = 200): AdapterResponse {
  return { status, headers: {}, body };
}

/** The serialised JSON body of a built request, parsed. */
export function parseBody(request: BuiltRequest): Record<string, unknown> {
  return JSON.parse(request.body ?? 'null') as Record<string, unknown>;
}

const MAGIC = {
  'image/png': [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a],
  'image/jpeg': [0xff, 0xd8, 0xff, 0xe0],
  'image/webp': [0x52, 0x49, 0x46, 0x46, 0x24, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50],
} as const;

/** A tiny data URI whose first bytes are the real magic number of `mime`. */
export function makeDataUri(mime: keyof typeof MAGIC, padding = 32): string {
  const bytes = Buffer.concat([Buffer.from(MAGIC[mime]), Buffer.alloc(padding, 7)]);
  return `data:${mime};base64,${bytes.toString('base64')}`;
}

/** Build a data URI of an exact decoded size (for the size limit). */
export function makeSizedDataUri(mime: keyof typeof MAGIC, size: number): string {
  const bytes = Buffer.concat([Buffer.from(MAGIC[mime]), Buffer.alloc(size - MAGIC[mime].length, 1)]);
  return `data:${mime};base64,${bytes.toString('base64')}`;
}

/** Run `action` and return what it threw (the test fails when it did not throw). */
export function catchError(action: () => unknown): unknown {
  try {
    action();
  } catch (error) {
    return error;
  }
  throw new Error('expected the action to throw');
}
