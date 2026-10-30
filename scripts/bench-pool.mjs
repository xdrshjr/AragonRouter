/**
 * Manual benchmark of the credential pool's hot path on an in-memory database.
 *
 *   node scripts/bench-pool.mjs [--keys 2000] [--cooling 0.5] [--runs 300]
 *
 * It loads the real TypeScript sources through a small resolver hook (the `@/` alias and
 * extension-less imports; Node >= 22.18 strips the types itself), fills a `:memory:` pool
 * and times `selectCredentialOrder` per strategy plus the whole `sendWithCredentialPool`
 * with a stubbed `fetch`. Nothing touches data/aragon.db and no network is used.
 * Numbers go into docs/plans/provider-credential-pool/acceptance/ACCEPTANCE.md.
 */
import { spawnSync } from 'node:child_process';
import { register } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

// The sources use TypeScript parameter properties, which need transform mode: re-run
// this script once with the flag (and without the noise of two expected warnings).
if (!process.execArgv.includes('--experimental-transform-types')) {
  const flags = [
    '--experimental-transform-types',
    '--disable-warning=MODULE_TYPELESS_PACKAGE_JSON',
    '--disable-warning=ExperimentalWarning',
  ];
  const child = spawnSync(
    process.execPath,
    [...flags, fileURLToPath(import.meta.url), ...process.argv.slice(2)],
    { stdio: 'inherit' },
  );
  process.exit(child.status ?? 1);
}

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

const hook = `
import { existsSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { dirname, join } from 'node:path';
const SRC = ${JSON.stringify(join(root, 'src'))};
function withExtension(base) {
  for (const candidate of [base + '.ts', base + '.tsx', join(base, 'index.ts')]) {
    if (existsSync(candidate)) return pathToFileURL(candidate).href;
  }
  return null;
}
export async function resolve(specifier, context, next) {
  if (specifier.startsWith('@/')) {
    const hit = withExtension(join(SRC, specifier.slice(2)));
    if (hit) return { url: hit, shortCircuit: true };
  }
  if (specifier.startsWith('.') && context.parentURL && context.parentURL.includes('/src/')) {
    const hit = withExtension(join(dirname(fileURLToPath(context.parentURL)), specifier));
    if (hit) return { url: hit, shortCircuit: true };
  }
  return next(specifier, context);
}
`;
register(`data:text/javascript,${encodeURIComponent(hook)}`, pathToFileURL(root).href);

function arg(name, fallback) {
  const at = process.argv.indexOf(`--${name}`);
  return at > 0 ? Number(process.argv[at + 1]) : fallback;
}

function percentile(sorted, share) {
  return sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * share))];
}

function report(label, samples) {
  const sorted = [...samples].sort((a, b) => a - b);
  const fmt = (value) => `${value.toFixed(3)} ms`;
  console.log(
    `${label.padEnd(34)} p50 ${fmt(percentile(sorted, 0.5))}  p95 ${fmt(percentile(sorted, 0.95))}  ` +
      `p99 ${fmt(percentile(sorted, 0.99))}`,
  );
}

function time(runs, work) {
  const samples = [];
  for (let index = 0; index < runs; index += 1) {
    const started = performance.now();
    work();
    samples.push(performance.now() - started);
  }
  return samples;
}

async function main() {
  const keys = arg('keys', 2000);
  const coolingShare = arg('cooling', 0.5);
  const runs = arg('runs', 300);
  process.env.DATABASE_PATH = ':memory:';
  process.env.ENCRYPTION_KEY = 'a'.repeat(64);
  process.env.SESSION_SECRET = 'bench-session-secret-0123456789abcdef';
  process.env.ADMIN_PASSWORD = 'bench-admin-password';

  const db = await import('@/lib/db');
  const providers = await import('@/lib/providers');
  const pool = await import('@/lib/provider-credentials');

  const provider = providers.createProvider({
    name: 'bench',
    protocol: 'anthropic',
    baseUrl: 'https://bench.invalid',
    apiKey: 'sk-bench-seed-0000000000000000',
    keyStrategy: 'failover',
  });
  const batch = Array.from({ length: keys - 1 }, (_, n) => `sk-bench-${String(n).padStart(6, '0')}-padpadpad`);
  // The import endpoint takes at most 1000 keys per call.
  for (let at = 0; at < batch.length; at += 500) {
    const text = batch.slice(at, at + 500).join(String.fromCharCode(10));
    pool.importCredentials(provider.id, { text }, Date.now(), { actor: 'bench' });
  }
  const cooldown = Date.now() + 10 * 60_000;
  db.execute(
    `UPDATE provider_credentials SET cooldown_until = ?, health = 'rate_limited'
      WHERE id IN (SELECT id FROM provider_credentials WHERE provider_id = ?
                    ORDER BY position DESC LIMIT ?)`,
    [cooldown, provider.id, Math.floor(keys * coolingShare)],
  );
  console.log(`pool: ${keys} keys, ${Math.round(coolingShare * 100)}% cooling, ${runs} runs each`);

  for (const strategy of ['failover', 'round-robin', 'random']) {
    providers.updateProvider(provider.id, { keyStrategy: strategy });
    report(`selectCredentialOrder (${strategy})`, time(runs, () => pool.selectCredentialOrder(provider.id)));
  }

  const input = { stubs: pool.listCandidateStubs(provider.id), strategy: 'failover', cursor: 0, now: Date.now() };
  report('orderCredentials (pure)', time(runs, () => pool.orderCredentials(input)));

  const samples = [];
  for (let index = 0; index < Math.min(runs, 200); index += 1) {
    const started = performance.now();
    await pool.sendWithCredentialPool({
      provider: { id: provider.id, name: 'bench', protocol: 'anthropic', baseUrl: 'https://bench.invalid' },
      budget: { remaining: 3 },
      send: async () => new Response('{}', { status: 200, headers: { 'content-type': 'application/json' } }),
    });
    samples.push(performance.now() - started);
  }
  report('sendWithCredentialPool (stub fetch)', samples);
}

await main();
