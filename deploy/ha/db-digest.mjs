#!/usr/bin/env node
// Logical digest of the tables that carry cross-node meaning. Used by the HA
// runbook to prove that the standby really received the primary's data, instead
// of trusting row counts (which cannot see an updated row).
//
//   node db-digest.mjs <db>   -> one JSON line per table plus a combined digest
//
// Only non-secret columns are read: credential ciphertext is included as
// ciphertext (it is already encrypted at rest), never as plaintext.

import { createHash } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';

const TABLES = {
  users: 'id, username, role, status, tier, password_hash',
  api_keys: 'id, key_prefix, key_hash, owner_user_id, revoked_at',
  providers: 'id, base_url, protocol, enabled, api_key_enc',
  model_routes: 'id, public_model_id, strategy, enabled, max_attempts',
  settings: 'key, value',
};

const db = new DatabaseSync(process.argv[2], { readOnly: true });
const combined = createHash('sha256');

for (const [table, columns] of Object.entries(TABLES)) {
  const rows = db.prepare(`SELECT ${columns} FROM ${table} ORDER BY 1`).all();
  const hash = createHash('sha256').update(JSON.stringify(rows)).digest('hex');
  combined.update(hash);
  console.log(JSON.stringify({ table, rows: rows.length, sha256: hash }));
}
console.log(JSON.stringify({ table: '__combined__', sha256: combined.digest('hex') }));
db.close();
