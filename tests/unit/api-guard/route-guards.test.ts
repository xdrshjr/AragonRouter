import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * L-20 / AC-41: the cross-site write guard lives in the wrappers, so the proof that no route
 * escapes it is structural. Every route file under `/api/admin` and `/api/me` that exports a
 * state-changing handler must run it through one of the registered wrappers. A new route that
 * forgets the wrapper turns this test red; there is no allow-list to grow.
 */

const API_ROOT = path.resolve(__dirname, '../../../src/app/api');
const GUARDED_SEGMENTS = ['admin', 'me'];
const UNSAFE_METHODS = ['POST', 'PUT', 'PATCH', 'DELETE'];
const WRAPPER_CALLS = ['withAdmin(', 'withAuth(', 'withMediaAdmin(', 'withMediaMember(',
  'withInstallAuth(', 'withAgentAdmin(', 'withAgentMember(', 'withSkillAdmin(',
  'withSkillMember(', 'withGraphAdmin(', 'withGraphMember('];

function collectRouteFiles(directory: string): string[] {
  const found: string[] = [];
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    const full = path.join(directory, entry.name);
    if (entry.isDirectory()) found.push(...collectRouteFiles(full));
    else if (entry.name === 'route.ts') found.push(full);
  }
  return found;
}

const UNSAFE_HANDLER_PATTERN = new RegExp(
  `export\\s+(?:async\\s+)?(?:function|const)\\s+(${UNSAFE_METHODS.join('|')})\\b`,
  'g',
);

/**
 * `login` is the one unauthenticated writer under these segments: it has no session to forge,
 * and its own cross-site exposure is the registered debt D-40.
 */
const UNAUTHENTICATED_HANDLERS: ReadonlySet<string> = new Set(['admin/session POST']);

interface UnsafeHandler {
  label: string;
  body: string;
}

/**
 * Each state-changing handler of a route source with the text up to the next export. Reading it
 * per handler matters: a file whose `POST` is wrapped and whose `DELETE` is not must not pass.
 */
function unsafeHandlersIn(route: string, source: string): UnsafeHandler[] {
  return [...source.matchAll(UNSAFE_HANDLER_PATTERN)].map((match) => {
    const rest = source.slice((match.index ?? 0) + match[0].length);
    const nextExport = rest.search(/\nexport\s/);
    return {
      label: `${route} ${match[1] ?? ''}`,
      body: nextExport < 0 ? rest : rest.slice(0, nextExport),
    };
  });
}

function unsafeHandlersOf(file: string): UnsafeHandler[] {
  const route = path.relative(API_ROOT, path.dirname(file)).replace(/\\/g, '/');
  return unsafeHandlersIn(route, fs.readFileSync(file, 'utf8'));
}

const isWrapped = (handler: UnsafeHandler): boolean =>
  WRAPPER_CALLS.some((call) => handler.body.includes(call));

describe('every state-changing console route runs through a guard wrapper (AC-41)', () => {
  const files = GUARDED_SEGMENTS.flatMap((segment) => collectRouteFiles(path.join(API_ROOT, segment)));
  const handlers = files.flatMap(unsafeHandlersOf);

  it('finds_the_routes_it_is_meant_to_police', () => {
    expect(files.length).toBeGreaterThan(50);
    expect(handlers.length).toBeGreaterThan(55);
  });

  it.each(handlers.map((handler) => [handler.label, handler] as const))('wraps_%s', (label, handler) => {
    if (UNAUTHENTICATED_HANDLERS.has(label)) return;
    expect(isWrapped(handler)).toBe(true);
  });

  it('notices_a_wrapped_post_next_to_a_bare_delete', () => {
    const source = [
      'export async function POST(r: Request) {',
      '  return withAdmin(r, () => ok({}));',
      '}',
      'export async function DELETE(r: Request) {',
      '  return ok({});',
      '}',
    ].join('\n');
    const found = unsafeHandlersIn('admin/example', source);
    expect(found.map((handler) => [handler.label, isWrapped(handler)])).toEqual([
      ['admin/example POST', true],
      ['admin/example DELETE', false],
    ]);
  });

  it('keeps_the_unauthenticated_exemption_list_to_handlers_that_exist', () => {
    const labels = new Set(handlers.map((handler) => handler.label));
    for (const exempt of UNAUTHENTICATED_HANDLERS) expect(labels.has(exempt)).toBe(true);
  });

  it('keeps_the_guard_predicates_in_one_module_with_one_definition_each', () => {
    const install = fs.readFileSync(path.resolve(API_ROOT,
      '../../lib/skill-install/http.ts'), 'utf8');
    expect(install).toContain('withAuth(request,');
    const helpers = fs.readFileSync(path.resolve(API_ROOT, '../../lib/api-helpers.ts'), 'utf8');
    expect(helpers.match(/function isUntrustedCookieWrite\(/g)).toHaveLength(1);
    expect(helpers.match(/function hasNonJsonCookieBody\(/g)).toHaveLength(1);
    expect(helpers.match(/function isCookieCarriedWrite\(/g)).toHaveLength(1);
  });
});
