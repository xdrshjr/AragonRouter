import { queryOne } from '@/lib/db';
import { validationError } from '@/lib/agent/errors';
import type { GenePatch } from '@/lib/agent/gene/repository';
import type { GeneInput } from '@/lib/agent/gene/validate';
import type { MemoryPatch } from '@/lib/agent/memory/repository';
import type { MemoryInput } from '@/lib/agent/memory/validate';
import type { GeneType, MemoryLoad, ScopeKind } from '@/lib/agent/types';

type Body = Record<string, unknown>;

function text(body: Body, name: string): string | undefined {
  const value = body[name];
  if (value === undefined) return undefined;
  if (typeof value !== 'string') throw validationError(name, `${name} must be a string`);
  return value;
}

function flag(body: Body, name: string): boolean | undefined {
  const value = body[name];
  if (value === undefined) return undefined;
  if (typeof value !== 'boolean') throw validationError(name, `${name} must be a boolean`);
  return value;
}

function tagList(body: Body): string[] | undefined {
  const value = body.tags;
  if (value === undefined) return undefined;
  if (!Array.isArray(value) || value.some((tag) => typeof tag !== 'string')) {
    throw validationError('tags', 'tags must be an array of strings');
  }
  return value as string[];
}

/** A key scope must name one of the caller's own keys: any other id reads as "not found". */
function readScope(userId: string, body: Body): { kind: ScopeKind; keyId?: string | null } | undefined {
  const raw = body.scope;
  if (raw === undefined) return undefined;
  const scope = (typeof raw === 'object' && raw !== null ? raw : {}) as Body;
  if (scope.kind === 'user') return { kind: 'user' };
  if (scope.kind !== 'key' || typeof scope.keyId !== 'string') {
    throw validationError('scope', 'scope must be {kind:"user"} or {kind:"key", keyId}');
  }
  const owned = queryOne<{ id: string }>('SELECT id FROM api_keys WHERE id = ? AND owner_user_id = ?', [
    scope.keyId,
    userId,
  ]);
  if (!owned) throw validationError('scope.keyId', 'unknown key');
  return { kind: 'key', keyId: scope.keyId };
}

function geneType(body: Body): GeneType {
  if (body.type !== 'knowledge' && body.type !== 'skill') {
    throw validationError('type', 'type must be knowledge or skill');
  }
  return body.type;
}

export function readGeneInput(userId: string, body: Body): GeneInput {
  return {
    type: geneType(body),
    name: text(body, 'name') ?? '',
    purpose: text(body, 'purpose'),
    trigger: text(body, 'trigger'),
    body: text(body, 'body') ?? '',
    tags: tagList(body),
    scope: readScope(userId, body),
    pinned: flag(body, 'pinned'),
  };
}

export function readGenePatch(userId: string, body: Body): { patch: GenePatch; expectedRevision?: number } {
  const expected = body.expectedRevision;
  if (expected !== undefined && (typeof expected !== 'number' || !Number.isInteger(expected))) {
    throw validationError('expectedRevision', 'expectedRevision must be an integer');
  }
  return {
    expectedRevision: expected as number | undefined,
    patch: {
      name: text(body, 'name'),
      purpose: text(body, 'purpose'),
      trigger: text(body, 'trigger'),
      body: text(body, 'body'),
      tags: tagList(body),
      pinned: flag(body, 'pinned'),
      scope: readScope(userId, body),
    },
  };
}

function load(body: Body): MemoryLoad | undefined {
  const value = body.load;
  if (value === undefined) return undefined;
  if (value !== 'pinned' && value !== 'auto' && value !== 'manual') {
    throw validationError('load', 'load must be pinned, auto or manual');
  }
  return value;
}

export function readMemoryInput(userId: string, body: Body): MemoryInput {
  return {
    title: text(body, 'title') ?? '',
    summary: text(body, 'summary'),
    body: text(body, 'body') ?? '',
    tags: tagList(body),
    load: load(body),
    enabled: flag(body, 'enabled'),
    scope: readScope(userId, body),
    source: 'user',
  };
}

export function readMemoryPatch(userId: string, body: Body): MemoryPatch {
  return {
    title: text(body, 'title'),
    summary: text(body, 'summary'),
    body: text(body, 'body'),
    tags: tagList(body),
    load: load(body),
    enabled: flag(body, 'enabled'),
    scope: readScope(userId, body),
  };
}
