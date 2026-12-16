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
  {
    id: 2,
    name: 'sde static data',
    // Filled and replaced wholesale by the SDE importer (services/sde/). Names
    // are CCP's English names. No foreign keys into these tables from app
    // data: a re-import deletes and re-inserts every row.
    sql: `
      CREATE TABLE sde_categories (
        id        INTEGER PRIMARY KEY,
        name      TEXT    NOT NULL,
        published BOOLEAN NOT NULL
      );
      CREATE TABLE sde_groups (
        id          INTEGER PRIMARY KEY,
        category_id INTEGER NOT NULL,
        name        TEXT    NOT NULL,
        published   BOOLEAN NOT NULL
      );
      CREATE INDEX idx_sde_groups_category ON sde_groups (category_id);
      CREATE TABLE sde_types (
        id            INTEGER PRIMARY KEY,
        group_id      INTEGER NOT NULL,
        name          TEXT    NOT NULL,
        published     BOOLEAN NOT NULL,
        meta_group_id INTEGER
      );
      CREATE INDEX idx_sde_types_group ON sde_types (group_id);
      -- Fit parsing resolves EFT names case-insensitively.
      CREATE INDEX idx_sde_types_lower_name ON sde_types (lower(name));

      -- Direct skill requirements of a type (requiredSkill1..6 and their
      -- levels). A skill's own prerequisites are rows with type_id = the skill.
      CREATE TABLE sde_type_skills (
        type_id  INTEGER  NOT NULL,
        skill_id INTEGER  NOT NULL,
        level    SMALLINT NOT NULL CHECK (level BETWEEN 1 AND 5),
        PRIMARY KEY (type_id, skill_id)
      );

      -- Training data per skill: rank (skillTimeConstant) and the primary and
      -- secondary character attribute ids (164 cha .. 168 wil).
      CREATE TABLE sde_skills (
        type_id             INTEGER PRIMARY KEY,
        rank                REAL    NOT NULL,
        primary_attribute   INTEGER,
        secondary_attribute INTEGER
      );

      -- 'sde_version' = CCP build number of the last successful import.
      CREATE TABLE sde_meta (
        key        TEXT        PRIMARY KEY,
        value      TEXT        NOT NULL,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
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
