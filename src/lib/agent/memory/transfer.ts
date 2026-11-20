import { AgentError, validationError } from '@/lib/agent/errors';
import { AGENT_LIMITS } from '@/lib/agent/limits';
import { createMemory, exportMemories } from '@/lib/agent/memory/repository';
import type { MemoryInput } from '@/lib/agent/memory/validate';
import type { MemoryLoad, MemoryNote } from '@/lib/agent/types';

export type TransferFormat = 'json' | 'markdown';

export interface ImportRequest {
  format: TransferFormat;
  content: string;
}

export interface ImportContext {
  perUserCap: number;
  now?: number;
}

export interface ImportResult {
  created: number;
  skipped: number;
  errors: { index: number; code: string }[];
}

const LOADS: readonly MemoryLoad[] = ['pinned', 'auto', 'manual'] as const;

/* ---- export ------------------------------------------------------------------------ */

export function exportMemoriesJson(userId: string): string {
  const memories = exportMemories(userId).map((note) => ({
    title: note.title,
    summary: note.summaryDerived ? '' : note.summary,
    body: note.body,
    tags: note.tags,
    load: note.load,
    enabled: note.enabled,
    status: note.status,
  }));
  return JSON.stringify({ version: 1, memories }, null, 2);
}

function escapeBody(body: string): string {
  return body.replace(/^(\\*#)/gm, '\\$1');
}

function unescapeBody(body: string): string {
  return body.replace(/^\\(\\*#)/gm, '$1');
}

function markdownEntry(note: MemoryNote): string {
  const meta = [`tags: ${note.tags.join(', ')}`, `load: ${note.load}`];
  if (!note.summaryDerived && note.summary) meta.push(`summary: ${note.summary}`);
  if (!note.enabled) meta.push('enabled: false');
  return `## ${note.title}\n${meta.join('\n')}\n\n${escapeBody(note.body)}\n`;
}

export function exportMemoriesMarkdown(userId: string): string {
  return exportMemories(userId).map(markdownEntry).join('\n');
}

/* ---- import ------------------------------------------------------------------------ */

function parseJsonItems(content: string): unknown[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(content);
  } catch {
    throw validationError('content', 'content is not valid JSON');
  }
  const list = Array.isArray(parsed) ? parsed : (parsed as { memories?: unknown } | null)?.memories;
  if (!Array.isArray(list)) throw validationError('content', 'expected {"memories": [...]}');
  return list;
}

function readMeta(line: string, item: Record<string, unknown>): boolean {
  const match = /^(tags|load|summary|enabled):\s?(.*)$/.exec(line);
  if (!match) return false;
  const [, key, value = ''] = match;
  if (key === 'tags') item.tags = value.split(',').map((tag) => tag.trim()).filter(Boolean);
  else if (key === 'enabled') item.enabled = value.trim() !== 'false';
  else item[key as string] = value.trim();
  return true;
}

function parseMarkdownBlock(block: string): Record<string, unknown> {
  const lines = block.split('\n');
  const item: Record<string, unknown> = { title: (lines.shift() ?? '').trim() };
  while (lines.length > 0 && readMeta(lines[0] ?? '', item)) lines.shift();
  if (lines[0]?.trim() === '') lines.shift();
  item.body = unescapeBody(lines.join('\n')).trim();
  return item;
}

function parseMarkdownItems(content: string): unknown[] {
  const normalized = `\n${content.replace(/\r\n/g, '\n')}`;
  return normalized
    .split(/\n## /)
    .slice(1)
    .map(parseMarkdownBlock);
}

function toInput(raw: unknown): MemoryInput {
  const item = (typeof raw === 'object' && raw !== null ? raw : {}) as Record<string, unknown>;
  const load = LOADS.includes(item.load as MemoryLoad) ? (item.load as MemoryLoad) : 'auto';
  return {
    title: item.title as string,
    summary: typeof item.summary === 'string' ? item.summary : undefined,
    body: item.body as string,
    tags: Array.isArray(item.tags) ? (item.tags as string[]) : undefined,
    load,
    enabled: item.enabled === false ? false : true,
    source: 'import',
  };
}

/**
 * Import up to 200 notes (1 MiB) from a JSON or Markdown export. Bad rows are skipped and
 * reported by index and code; rows that already exist count as `skipped`.
 */
export function importMemories(userId: string, request: ImportRequest, ctx: ImportContext): ImportResult {
  if (request.format !== 'json' && request.format !== 'markdown') {
    throw validationError('format', 'format must be json or markdown');
  }
  if (typeof request.content !== 'string') throw validationError('content', 'content must be a string');
  if (Buffer.byteLength(request.content) > AGENT_LIMITS.importMaxBytes) {
    throw validationError('content', 'content is larger than 1 MiB');
  }
  const items = request.format === 'json' ? parseJsonItems(request.content) : parseMarkdownItems(request.content);
  if (items.length > AGENT_LIMITS.importMaxItems) {
    throw validationError('content', `at most ${AGENT_LIMITS.importMaxItems} notes per import`);
  }
  const result: ImportResult = { created: 0, skipped: 0, errors: [] };
  items.forEach((raw, index) => {
    try {
      createMemory(userId, toInput(raw), { perUserCap: ctx.perUserCap, now: ctx.now });
      result.created += 1;
    } catch (error) {
      if (!(error instanceof AgentError)) throw error;
      if (error.code === 'AGENT_CONFLICT') result.skipped += 1;
      else result.errors.push({ index, code: error.code });
    }
  });
  return result;
}
