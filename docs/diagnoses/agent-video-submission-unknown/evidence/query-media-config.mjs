/**
 * Read-only evidence collector #2: how the ai_video upstream is configured.
 *
 * Prints the column list of the media tables first, then the provider, credential-pool
 * and egress rows. Read-only handle, no writes.
 */
import { DatabaseSync } from 'node:sqlite';

const dbPath = process.argv[2] ?? '/opt/aragon-router/data/aragon.db';
const db = new DatabaseSync(dbPath, { readOnly: true });

const TABLES = [
  'capability_providers',
  'capability_credentials',
  'capability_provider_egress',
  'capabilities',
];

for (const table of TABLES) {
  const columns = db
    .prepare(`SELECT name FROM pragma_table_info(?)`)
    .all(table)
    .map((row) => row.name);
  console.log(`\n=== ${table} columns ===\n${columns.join(', ')}`);
}

console.log('\n=== capability_providers (ai_video) ===');
for (const row of db
  .prepare(`SELECT * FROM capability_providers WHERE capability_id = 'ai_video'`)
  .all()) {
  console.log(JSON.stringify(row, null, 0));
}

console.log('\n=== capability_credentials (ai_video) ===');
for (const row of db
  .prepare(
    `SELECT c.* FROM capability_credentials c
       JOIN capability_providers p ON p.id = c.provider_id
      WHERE p.capability_id = 'ai_video'`,
  )
  .all()) {
  console.log(JSON.stringify(row, null, 0));
}

console.log('\n=== capability_provider_egress ===');
for (const row of db.prepare('SELECT * FROM capability_provider_egress').all()) {
  console.log(JSON.stringify(row, null, 0));
}

console.log('\n=== capabilities ===');
for (const row of db.prepare('SELECT * FROM capabilities').all()) {
  console.log(JSON.stringify(row, null, 0));
}
