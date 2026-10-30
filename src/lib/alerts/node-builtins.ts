/**
 * Load a Node built-in at call time instead of with a static `node:` import.
 *
 * The alert code is reachable from `instrumentation.ts`, which Next also compiles for the
 * Edge runtime; webpack cannot resolve a static `node:` specifier there and fails the whole
 * build (the same reason `src/lib/db.ts` loads `node:sqlite` lazily). This code only ever
 * runs on the Node.js server, where `process.getBuiltinModule` exists (Node >= 22.3).
 */
export function nodeBuiltin<T>(id: string): T {
  const runtime = process as NodeJS.Process & { getBuiltinModule?: (name: string) => unknown };
  const loaded = runtime.getBuiltinModule?.(id);
  if (loaded === undefined || loaded === null) {
    throw new Error(`the Node.js built-in ${id} is not available in this runtime`);
  }
  return loaded as T;
}
