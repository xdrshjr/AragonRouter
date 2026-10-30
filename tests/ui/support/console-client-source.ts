import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const SRC = fileURLToPath(new URL('../../../src/', import.meta.url));

/**
 * The console's typed client, as one string.
 *
 * `src/components/console/api` is a directory of scope modules (`transport`, `shapes`,
 * `admin`, `routes`, `auth`, `me`) behind a re-exporting `index.ts`, so the static evidence
 * that used to read the single `api.ts` reads the whole client instead. Concatenating it
 * keeps every assertion about the client as a *whole* - "exactly one fetch call", "these
 * endpoint paths go through the shared transport" - instead of pinning a file name that a
 * refactor is allowed to change.
 */
export function readConsoleClientSource(): string {
  const dir = join(SRC, 'components/console/api');
  return readdirSync(dir)
    .filter((entry) => entry.endsWith('.ts'))
    .sort()
    .map((entry) => readFileSync(join(dir, entry), 'utf8'))
    .join('\n');
}
