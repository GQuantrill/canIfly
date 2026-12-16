import { db } from './db.js';
import { createLogger } from './utils/logger.js';

const log = createLogger('migrate');

// Numbered migrations, each applied once, in order, inside its own
// transaction. Never edit a migration that has shipped: add a new one.
// An advisory lock stops two server processes migrating at the same time.
export const MIGRATIONS: { id: number; name: string; sql: string }[] = [
  {
    id: 1,
    name: 'users and org managers',
    sql: `
      CREATE TABLE users (
        id               SERIAL      PRIMARY KEY,
        character_id     BIGINT      UNIQUE NOT NULL,
        character_name   TEXT        NOT NULL,
        corp_id          BIGINT,
        alliance_id      BIGINT,
        access_token     TEXT,
        refresh_token    TEXT,
        token_expires_at TIMESTAMPTZ,
        esi_scopes       TEXT[],
        site_admin       BOOLEAN     NOT NULL DEFAULT FALSE,
        blocked          BOOLEAN     NOT NULL DEFAULT FALSE,
        last_login_at    TIMESTAMPTZ,
        created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at       TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
      CREATE INDEX idx_users_corp     ON users (corp_id);
      CREATE INDEX idx_users_alliance ON users (alliance_id);

      -- Who may manage a corp's or alliance's doctrines. Keyed on the EVE
      -- character id, so a manager can be named before they first log in.
      CREATE TABLE org_managers (
        org_kind      TEXT        NOT NULL CHECK (org_kind IN ('corp', 'alliance')),
        org_id        BIGINT      NOT NULL,
        character_id  BIGINT      NOT NULL,
        added_by      INTEGER     REFERENCES users(id) ON DELETE SET NULL,
        created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        PRIMARY KEY (org_kind, org_id, character_id)
      );
      CREATE INDEX idx_org_managers_char ON org_managers (character_id);
    `,
  },
];

const LOCK_KEY = 0x63_61_6e_31; // "can1"

export async function migrate(): Promise<void> {
  const client = await db.connect();
  try {
    await client.query('SELECT pg_advisory_lock($1)', [LOCK_KEY]);
    await client.query(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        id         INTEGER     PRIMARY KEY,
        name       TEXT        NOT NULL,
        applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )`);
    const { rows } = await client.query<{ id: number }>('SELECT id FROM schema_migrations');
    const done = new Set(rows.map((r) => r.id));
    for (const m of MIGRATIONS) {
      if (done.has(m.id)) continue;
      await client.query('BEGIN');
      try {
        await client.query(m.sql);
        await client.query('INSERT INTO schema_migrations (id, name) VALUES ($1, $2)', [m.id, m.name]);
        await client.query('COMMIT');
        log.info(`applied ${m.id}: ${m.name}`);
      } catch (err) {
        await client.query('ROLLBACK').catch(() => {});
        throw err;
      }
    }
  } finally {
    await client.query('SELECT pg_advisory_unlock($1)', [LOCK_KEY]).catch(() => {});
    client.release();
  }
}
