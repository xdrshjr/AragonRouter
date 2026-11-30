#!/usr/bin/env node
// ---------------------------------------------------------------------------
// AragonRouter — take a consistent snapshot of the live SQLite database.
//
// Why `VACUUM INTO` and not `cp`: the gateway runs in WAL mode, so a plain file
// copy of aragon.db without its -wal side file loses every committed-but-not-
// checkpointed transaction. `VACUUM INTO` opens a read transaction, writes a
// single self-contained file with no WAL, and is safe to run against a database
// that the gateway is actively writing to.
//
// The connection is opened read-only on purpose: a snapshot job must never be
// able to mutate the primary's data, and a read-only handle cannot take the
// write lock away from the relay.
//
// Usage:  node aragon-snapshot.mjs <source.db> <target.db>
// Output: one JSON line with the row counts that were copied, so the standby
//         side can prove it received what the primary promised.
// ---------------------------------------------------------------------------

import { DatabaseSync } from 'node:sqlite';
import { existsSync, rmSync, statSync } from 'node:fs';

const COUNTED_TABLES = ['users', 'user_sessions', 'api_keys', 'providers', 'request_logs'];

function main(argv) {
  const [source, target] = argv.slice(2);
  if (!source || !target) {
    console.error('usage: aragon-snapshot.mjs <source.db> <target.db>');
    process.exit(2);
  }
  if (!existsSync(source)) {
    console.error(`source database not found: ${source}`);
    process.exit(3);
  }
  // VACUUM INTO refuses to overwrite, so a stale file from a crashed run has to
  // go first; anything left there is by definition not a valid snapshot.
  if (existsSync(target)) rmSync(target);

  const db = new DatabaseSync(source, { readOnly: true });
  try {
    db.exec(`VACUUM INTO '${target.replace(/'/g, "''")}'`);
    const counts = {};
    for (const table of COUNTED_TABLES) {
      counts[table] = Number(db.prepare(`SELECT COUNT(*) AS c FROM ${table}`).get().c);
    }
    console.log(JSON.stringify({
      ok: true,
      target,
      bytes: statSync(target).size,
      counts,
    }));
  } finally {
    db.close();
  }
}

main(process.argv);
