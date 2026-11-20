/** Opaque list cursors shared by the gene and memory repositories (spec 7.1). */

export const DEFAULT_PAGE_LIMIT = 50;
export const MAX_PAGE_LIMIT = 100;

export function clampLimit(limit: number | undefined): number {
  if (limit === undefined || !Number.isFinite(limit)) return DEFAULT_PAGE_LIMIT;
  return Math.min(MAX_PAGE_LIMIT, Math.max(1, Math.trunc(limit)));
}

export interface KeysetCursor {
  at: number;
  id: string;
}

export function encodeKeyset(cursor: KeysetCursor): string {
  return Buffer.from(`k|${cursor.at}|${cursor.id}`).toString('base64url');
}

export function decodeKeyset(raw: string | null | undefined): KeysetCursor | null {
  if (!raw) return null;
  try {
    const [tag, at, id] = Buffer.from(raw, 'base64url').toString('utf8').split('|');
    const parsed = Number(at);
    return tag === 'k' && Number.isFinite(parsed) && id ? { at: parsed, id } : null;
  } catch {
    return null;
  }
}

export function encodeOffset(offset: number): string {
  return Buffer.from(`o|${offset}`).toString('base64url');
}

export function decodeOffset(raw: string | null | undefined): number {
  if (!raw) return 0;
  try {
    const [tag, value] = Buffer.from(raw, 'base64url').toString('utf8').split('|');
    const parsed = Number(value);
    return tag === 'o' && Number.isInteger(parsed) && parsed >= 0 ? parsed : 0;
  } catch {
    return 0;
  }
}

/** Escape `%`, `_` and the escape character for a `LIKE ... ESCAPE '\'` pattern. */
export function likePattern(text: string): string {
  return `%${text.replace(/[\\%_]/g, (ch) => `\\${ch}`)}%`;
}
