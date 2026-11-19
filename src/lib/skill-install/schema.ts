/** Additive DDL deliberately has no database imports. */
export const SKILL_INSTALL_SCHEMA_DDL = `
CREATE TABLE IF NOT EXISTS skill_installations (
  id TEXT PRIMARY KEY,
  owner_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  session_id TEXT NOT NULL,
  token_hash TEXT NOT NULL UNIQUE,
  target TEXT NOT NULL CHECK (target IN ('codex','claude','cursor','generic')),
  locale TEXT NOT NULL CHECK (locale IN ('en','zh-CN')),
  base_url TEXT NOT NULL,
  name TEXT NOT NULL,
  state TEXT NOT NULL CHECK (state IN ('issued','claimed','completed','expired','revoked')),
  api_key_id TEXT REFERENCES api_keys(id),
  credential_enc TEXT,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  claimed_at INTEGER,
  confirmed_at INTEGER,
  ended_at INTEGER,
  CHECK (expires_at > created_at),
  CHECK (
    (state = 'issued' AND api_key_id IS NULL AND credential_enc IS NULL)
    OR (state = 'claimed' AND api_key_id IS NOT NULL AND credential_enc IS NOT NULL)
    OR (state = 'completed' AND api_key_id IS NOT NULL AND credential_enc IS NULL)
    OR (state IN ('expired','revoked') AND credential_enc IS NULL)
  )
);
CREATE INDEX IF NOT EXISTS idx_skill_installations_owner
  ON skill_installations(owner_user_id, created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_skill_installations_expiry
  ON skill_installations(state, expires_at);
CREATE UNIQUE INDEX IF NOT EXISTS idx_skill_installations_key
  ON skill_installations(api_key_id) WHERE api_key_id IS NOT NULL;
`;
