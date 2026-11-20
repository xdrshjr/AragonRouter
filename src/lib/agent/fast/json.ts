const DEFAULT_MAX_BYTES = 64 * 1024;

/**
 * Parse a model reply that must be one JSON object. Tolerates a code fence and chatter around
 * the object; rejects arrays, scalars and anything larger than `maxBytes`.
 */
export function parseStrictJson(
  text: string,
  maxBytes: number = DEFAULT_MAX_BYTES,
): Record<string, unknown> | null {
  if (Buffer.byteLength(text, 'utf8') > maxBytes) return null;
  const unfenced = text.replace(/```[a-zA-Z0-9_-]*\n?/g, '').trim();
  return asObject(attempt(unfenced)) ?? asObject(attempt(sliceObject(unfenced)));
}

function attempt(candidate: string | null): unknown {
  if (candidate === null) return null;
  try {
    return JSON.parse(candidate);
  } catch {
    return null;
  }
}

function sliceObject(text: string): string | null {
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  return start >= 0 && end > start ? text.slice(start, end + 1) : null;
}

function asObject(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}
