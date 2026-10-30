/**
 * Fill a THROW-AWAY dev instance with a demo credential pool, for screenshots and manual
 * acceptance. It talks to the gateway over HTTP only (admin API), so it never opens a
 * database file; point it at an instance started with its own DATABASE_PATH
 * (scripts/start-dev.ps1 -DatabasePath <temp file>), never at your real data/aragon.db.
 *
 *   SEED_ADMIN_PASSWORD=<admin password> node scripts/seed-credential-demo.mjs \
 *       --base http://127.0.0.1:3000 --stub http://127.0.0.1:<stub port> [--keys 300] --yes
 *
 * The admin password is read from the environment only (a command-line password would end
 * up in shell history and process lists). All keys are fake `stub-*` strings that only the
 * local stub upstream (tests/integration/stub-upstream.mjs) understands.
 *
 * Exit codes: 0 done, 2 bad arguments / refused target, 3 the gateway rejected a request.
 */
import { pathToFileURL } from 'node:url';

export class SeedError extends Error {
  constructor(message, exitCode) {
    super(message);
    this.exitCode = exitCode;
  }
}

const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '[::1]', '::1']);
const DEFAULT_KEYS = 300;
const MAX_KEYS = 2000;
/** The import endpoint takes at most 1000 keys per request. */
const IMPORT_CHUNK = 500;

/** Share of keys per behaviour (the rest are plain healthy keys). */
const MIX = [
  ['stub-rate-limited-', 0.1],
  ['stub-invalid-', 0.1],
  ['stub-exhausted-', 0.05],
  ['stub-slow-', 0.05],
  ['stub-model-denied-', 0.05],
];

export function parseArgs(argv) {
  const options = { keys: DEFAULT_KEYS, yes: false, allowRemote: false };
  const valued = { '--base': 'base', '--stub': 'stub', '--keys': 'keys' };
  for (let index = 0; index < argv.length; index += 1) {
    const flag = argv[index];
    if (flag === '--password' || flag.startsWith('--password=')) {
      throw new SeedError('refusing --password: set SEED_ADMIN_PASSWORD in the environment', 2);
    }
    if (flag === '--yes') options.yes = true;
    else if (flag === '--allow-remote') options.allowRemote = true;
    else if (flag in valued) {
      const value = argv[(index += 1)];
      if (!value || value.startsWith('--')) throw new SeedError(`${flag} needs a value`, 2);
      options[valued[flag]] = flag === '--keys' ? Number(value) : value;
    } else {
      throw new SeedError(`unknown argument ${flag}`, 2);
    }
  }
  return options;
}

/** @throws SeedError when the target is missing, remote (without --allow-remote) or unconfirmed. */
export function validateOptions(options, env) {
  if (!options.base) throw new SeedError('--base <gateway url> is required', 2);
  if (!options.stub) throw new SeedError('--stub <stub upstream url> is required', 2);
  if (!env.SEED_ADMIN_PASSWORD) throw new SeedError('SEED_ADMIN_PASSWORD is not set', 2);
  if (!Number.isInteger(options.keys) || options.keys < 10 || options.keys > MAX_KEYS) {
    throw new SeedError(`--keys must be an integer between 10 and ${MAX_KEYS}`, 2);
  }
  let host;
  try {
    host = new URL(options.base).hostname;
    new URL(options.stub);
  } catch {
    throw new SeedError('--base and --stub must be absolute URLs', 2);
  }
  if (!LOOPBACK_HOSTS.has(host) && !options.allowRemote) {
    throw new SeedError(`refusing non-loopback target ${host}; pass --allow-remote to override`, 2);
  }
  if (!options.yes) {
    throw new SeedError(`this will add ~${options.keys} fake keys to ${options.base}; add --yes`, 2);
  }
}

/** Fake keys with the documented behaviour mix; deterministic for a given count. */
export function buildDemoKeys(count) {
  const keys = [];
  for (const [prefix, share] of MIX) {
    const n = Math.round(count * share);
    for (let i = 0; i < n; i += 1) keys.push(`${prefix}${String(i + 1).padStart(4, '0')}-demo-key`);
  }
  for (let i = 0; keys.length < count; i += 1) {
    keys.push(`stub-ok-${String(i + 1).padStart(4, '0')}-demo-key`);
  }
  return keys.slice(0, count);
}

async function call(base, path, { method = 'POST', body, cookie } = {}) {
  const response = await fetch(new URL(path, base), {
    method,
    headers: { 'content-type': 'application/json', ...(cookie ? { cookie } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  if (!response.ok) {
    throw new SeedError(`${method} ${path} -> HTTP ${response.status}`, 3);
  }
  return { response, data: text ? JSON.parse(text).data : null };
}

async function seed(options, env, log) {
  const login = await call(options.base, '/api/admin/session', {
    body: { password: env.SEED_ADMIN_PASSWORD },
  });
  const cookie = String(login.response.headers.get('set-cookie')).split(';')[0];
  const keys = buildDemoKeys(options.keys);
  const [first, ...rest] = keys;
  const created = await call(options.base, '/api/admin/providers', {
    cookie,
    body: {
      name: 'Demo · Anthropic (stub)',
      protocol: 'anthropic',
      baseUrl: options.stub,
      apiKeys: [first],
      keyStrategy: 'failover',
    },
  });
  const providerId = created.data.id;
  let imported = 0;
  for (let at = 0; at < rest.length; at += IMPORT_CHUNK) {
    const text = rest.slice(at, at + IMPORT_CHUNK).join(String.fromCharCode(10));
    const done = await call(options.base, `/api/admin/providers/${providerId}/credentials/import`, {
      cookie,
      body: { text, labelPrefix: 'Demo ' },
    });
    imported += done.data.imported;
  }
  log(`provider ${providerId}: imported ${imported} of ${rest.length} keys`);
  return { providerId, cookie };
}

export async function main(argv, env = process.env, log = console.log) {
  try {
    const options = parseArgs(argv);
    validateOptions(options, env);
    log(`seeding ${options.base} with ${options.keys} fake keys (stub: ${options.stub})`);
    const { providerId } = await seed(options, env, log);
    log(`done. Open ${new URL(`/console/providers/${providerId}`, options.base)}`);
    return 0;
  } catch (error) {
    if (error instanceof SeedError) {
      console.error(`error: ${error.message}`);
      return error.exitCode;
    }
    console.error(`error: ${error?.message ?? error}`);
    return 3;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = await main(process.argv.slice(2));
}
