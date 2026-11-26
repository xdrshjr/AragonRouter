import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { builtinModules } from 'node:module';
import { describe, expect, it } from 'vitest';
import { getApiDocSections, getDocOperations } from '@/shared/api-docs/catalog';
import { DOC_ERRORS, DOC_JOB_ERRORS } from '@/shared/api-docs/error-guide';
import { CAPABILITY_IDS, JOB_ERROR_CODES, JOB_STATUSES } from '@/lib/media/types';
import { MEDIA_ERROR_STATUS } from '@/lib/media/errors';
import ts from 'typescript';
import { limitsFor } from '@/lib/media/limits';
import { ASSET_MIME_TABLE } from '@/lib/media/assets/paths';
import { VIDEO_MODEL_SPECS } from '@/lib/media/adapters/ark-video-specs';

function expectSameShape(actual: unknown, expected: unknown): void {
  if (Array.isArray(expected)) {
    expect(Array.isArray(actual)).toBe(true);
    const list = actual as unknown[];
    expect(list.length).toBeGreaterThan(0);
    for (const item of list) expectSameShape(item, expected[0]);
  } else if (expected !== null && typeof expected === 'object') {
    expect(actual).not.toBeNull();
    expect(typeof actual).toBe('object');
    expect(Object.keys(actual as object).sort()).toEqual(Object.keys(expected).sort());
    for (const key of Object.keys(expected)) {
      expectSameShape((actual as Record<string, unknown>)[key],
        (expected as Record<string, unknown>)[key]);
    }
  } else expect(typeof actual).toBe(typeof expected);
}

function visitDependencies(file: string, visited: Set<string>): void {
  if (visited.has(file)) return;
  visited.add(file);
  expect(file).not.toMatch(/src\/lib\//);
  const source = readFileSync(file, 'utf8');
  expect(source.split('\n').length, file).toBeLessThanOrEqual(1000);
  const parsed = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true);
  const names: string[] = [];
  function collect(node: ts.Node): void {
    if ((ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) &&
      node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier)) {
      names.push(node.moduleSpecifier.text);
    }
    if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword &&
      node.arguments[0] && ts.isStringLiteral(node.arguments[0])) {
      names.push(node.arguments[0].text);
    }
    if (ts.isImportTypeNode(node) && ts.isLiteralTypeNode(node.argument) &&
      ts.isStringLiteral(node.argument.literal)) names.push(node.argument.literal.text);
    ts.forEachChild(node, collect);
  }
  collect(parsed);
  for (const name of names) {
    expect(name.startsWith('node:') || builtinModules.includes(name), `${file}: ${name}`)
      .toBe(false);
    expect(name).not.toMatch(/^next\/(headers|server)$/);
    if (!name.startsWith('.') && !name.startsWith('@/')) continue;
    const candidate = name.startsWith('@/') ? 'src/' + name.slice(2)
      : resolve(file, '..', name).replaceAll('\\', '/');
    const target = [candidate + '.ts', candidate + '.tsx', candidate + '/index.ts']
      .find((path) => existsSync(path));
    expect(target, `${file}: unresolved ${name}`).toBeDefined();
    if (target) visitDependencies(target.replaceAll('\\', '/'), visited);
  }
}

function readOperations(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = `${directory}/${entry.name}`;
    if (entry.isDirectory()) return readOperations(path);
    if (entry.name !== 'route.ts') return [];
    const source = readFileSync(path, 'utf8');
    const route = path.replace('src/app', '').replace('/route.ts', '')
      .replace(/\[([^\]]+)\]/g, '{$1}');
    return [...source.matchAll(/export (?:async )?function (GET|POST|DELETE)\b/g)]
      .map((match) => `${match[1]} ${route}`);
  });
}

describe('public API reference contract', () => {
  it('keeps image response counts consistent with the requested batch size', () => {
    const operation = getDocOperations().find((entry) => entry.id === 'image-generation')!;
    for (const example of operation.examples) {
      const result = example.responseExample as {
        data: { assets: readonly unknown[]; failed: number };
      };
      expect(result.data.assets.length + result.data.failed, example.id)
        .toBe(example.body?.count ?? 1);
    }
  });
  it('covers every real client operation exactly once', () => {
    const operations = getDocOperations();
    const actual = operations.map((operation) => `${operation.method} ${operation.path}`);
    // 21 before the graph workflow plane, plus its four client operations (README §21.5).
    expect(actual).toHaveLength(25);
    expect(new Set(actual).size).toBe(25);
    expect(actual.sort()).toEqual(readOperations('src/app/api/v1').sort());
    for (const operation of operations) {
      expect(existsSync(resolve(operation.sourcePath)), operation.sourcePath).toBe(true);
      expect(operation.examples.length).toBeGreaterThan(0);
      for (const example of operation.examples) {
        expect(example.method).toBe(operation.method);
        expect(example.path).toBe(operation.path);
        expect(example.successStatuses.length).toBeGreaterThan(0);
        expect(example.successStatuses.every((status) =>
          operation.successStatuses.includes(status))).toBe(true);
      }
    }
  });

  it('keeps the six capability and server error vocabularies complete', () => {
    expect(getDocOperations().flatMap((operation) => operation.capabilityId ?? []).sort())
      .toEqual([...CAPABILITY_IDS].sort());
    expect(DOC_ERRORS.map((entry) => entry.code).sort())
      .toEqual(Object.keys(MEDIA_ERROR_STATUS).sort());
    for (const entry of DOC_ERRORS) expect(entry.status).toBe(MEDIA_ERROR_STATUS[entry.code]);
    expect(DOC_JOB_ERRORS.map((entry) => entry.code).sort()).toEqual([...JOB_ERROR_CODES].sort());
    expect([...JOB_STATUSES].sort())
      .toEqual(['queued', 'running', 'succeeded', 'failed', 'expired', 'cancelled'].sort());
  });

  it('uses stable unique sections and resolves related operations', () => {
    const sections = getApiDocSections();
    expect(new Set(sections.map((section) => section.id)).size).toBe(sections.length);
    const ids = new Set(getDocOperations().map((operation) => operation.id));
    for (const section of sections) {
      expect(section.id).toMatch(/^[a-z][a-z-]*$/);
      for (const id of section.relatedOperationIds ?? []) expect(ids.has(id)).toBe(true);
    }
  });

  it('keeps every shared value and type dependency free of server and Node modules', () => {
    const visited = new Set<string>();
    for (const entry of readdirSync('src/shared/api-docs')) {
      if (entry.endsWith('.ts')) visitDependencies('src/shared/api-docs/' + entry, visited);
    }
    expect(visited.size).toBeGreaterThan(15);
  });

  /**
   * `src/shared/**` is what the console is allowed to import from the server side (spec E R-14):
   * a second shared module must not arrive without the same "no server dependency" guarantee.
   *
   * `src/shared/gateway-origin/pure.ts` is named as a **single file** rather than scanned by
   * directory: the folder's other half (`src/gateway-origin/server.ts`) legitimately needs
   * `next/headers` and `@/lib/env`, and `visitDependencies` asserts against both. Only the
   * pure module may live under `src/shared`.
   */
  it('holds every shared module to the same no-dependency rule', () => {
    const visited = new Set<string>();
    visitDependencies('src/shared/gateway-origin/pure.ts', visited);
    for (const directory of ['src/shared/api-docs', 'src/shared/skills']) {
      for (const entry of readdirSync(directory)) {
        if (entry.endsWith('.ts')) visitDependencies(`${directory}/${entry}`, visited);
      }
    }
    expect(visited.has('src/shared/skills/readiness.ts')).toBe(true);
    expect(visited.has('src/shared/gateway-origin/pure.ts')).toBe(true);
    expect(visited.size).toBeGreaterThan(16);
  });

  /**
   * The other direction of the same rule: exactly one module may read the request, and it
   * must not sit under `src/shared`. A client component importing it would drag
   * `next/headers` into the browser bundle, which fails the build in a way that is hard to
   * trace back to this feature.
   */
  it('keeps next/headers consumers out of src/shared', () => {
    const consumers = readdirSync('src/gateway-origin')
      .filter((entry) => entry.endsWith('.ts'))
      .filter((entry) => readFileSync(`src/gateway-origin/${entry}`, 'utf8')
        .includes("from 'next/headers'"));
    expect(consumers).toEqual(['server.ts']);
    expect(readFileSync('src/shared/gateway-origin/pure.ts', 'utf8'))
      .not.toMatch(/from 'next\/headers'|from 'node:|@\/lib\//);
  });

  it('documents every stored MIME while keeping speech streaming restricted to MP3', () => {
    const asset = getDocOperations().find((operation) => operation.id === 'get-asset')!;
    expect([...asset.examples[0]!.responseContentTypes!].sort())
      .toEqual(ASSET_MIME_TABLE.map((entry) => entry.mime).sort());
    const speech = getDocOperations().find((operation) => operation.id === 'speech')!;
    expect(speech.examples.find((entry) => entry.responseKind === 'binary')!.responseContentTypes)
      .toEqual(['audio/mpeg']);
  });

  it('matches every nested live-discovery limits key and DTO shape', () => {
    const operation = getDocOperations().find((entry) => entry.id === 'capabilities')!;
    const response = operation.examples[0]!.responseExample as { data: {
      id: (typeof CAPABILITY_IDS)[number]; limits: Record<string, unknown>;
    }[] };
    expect(response.data.map((entry) => entry.id)).toEqual([...CAPABILITY_IDS]);
    for (const entry of response.data) {
      const live = limitsFor(entry.id, [{ preset: 'example', params: {
        defaultModel: 'public-model', resourceId: 'seed-tts-2.0',
      } }]);
      expectSameShape(entry.limits, live);
      if (entry.id === 'ai_video') {
        const models = entry.limits.models as { profile: string }[];
        for (const model of models) {
          expect(VIDEO_MODEL_SPECS.map((spec) => spec.profile)).toContain(model.profile);
        }
      }
    }
  });
});
