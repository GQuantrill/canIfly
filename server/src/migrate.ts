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
  {
    id: 3,
    name: 'doctrines and fits',
    // Type ids (ship, skills, items) are not foreign keys: the SDE tables are
    // replaced wholesale on every import.
    sql: `
      CREATE TABLE doctrines (
        id          SERIAL      PRIMARY KEY,
        org_kind    TEXT        NOT NULL CHECK (org_kind IN ('corp', 'alliance')),
        org_id      BIGINT      NOT NULL,
        name        TEXT        NOT NULL CHECK (length(name) BETWEEN 1 AND 100),
        description TEXT        NOT NULL DEFAULT '' CHECK (length(description) <= 4000),
        created_by  INTEGER     REFERENCES users(id) ON DELETE SET NULL,
        created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
      CREATE UNIQUE INDEX idx_doctrines_org_name ON doctrines (org_kind, org_id, lower(name));

      CREATE TABLE fits (
        id           SERIAL      PRIMARY KEY,
        doctrine_id  INTEGER     NOT NULL REFERENCES doctrines(id) ON DELETE CASCADE,
        name         TEXT        NOT NULL CHECK (length(name) BETWEEN 1 AND 100),
        ship_type_id INTEGER     NOT NULL,
        eft_text     TEXT        NOT NULL CHECK (length(eft_text) <= 20000),
        -- Resolved items: [{ typeId, name, categoryId, qty, countsForSkills }]
        items        JSONB       NOT NULL,
        created_by   INTEGER     REFERENCES users(id) ON DELETE SET NULL,
        created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at   TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
      CREATE INDEX idx_fits_doctrine ON fits (doctrine_id);

      -- required_level: what the fit's items need (from the SDE), 0 for a
      --   skill a manager added by hand.
      -- min_level: the pilot must have this; a manager may raise it above
      --   required_level, never lower.
      -- recommended_level: optional target set by a manager.
      CREATE TABLE fit_skill_levels (
        fit_id            INTEGER  NOT NULL REFERENCES fits(id) ON DELETE CASCADE,
        skill_type_id     INTEGER  NOT NULL,
        required_level    SMALLINT NOT NULL CHECK (required_level BETWEEN 0 AND 5),
        min_level         SMALLINT NOT NULL CHECK (min_level BETWEEN 0 AND 5),
        recommended_level SMALLINT CHECK (recommended_level BETWEEN 1 AND 5),
        PRIMARY KEY (fit_id, skill_type_id),
        CHECK (min_level >= required_level),
        CHECK (recommended_level IS NULL OR recommended_level >= min_level),
        CHECK (min_level > 0 OR recommended_level IS NOT NULL)
      );
    `,
  },
  {
    id: 4,
    name: 'alpha caps, doctrine history, affiliation check time',
    sql: `
      -- Highest level an alpha clone can use per skill (cloneGrades.jsonl;
      -- the grades are identical, so the max over them). Filled by the importer.
      CREATE TABLE sde_alpha_caps (
        skill_id INTEGER  PRIMARY KEY,
        level    SMALLINT NOT NULL CHECK (level BETWEEN 0 AND 5)
      );

      -- Who changed what in a doctrine. No foreign keys: history outlives the
      -- doctrine or fit it describes. user_id NULL = the system (SDE update).
      CREATE TABLE doctrine_history (
        id          BIGSERIAL   PRIMARY KEY,
        org_kind    TEXT        NOT NULL,
        org_id      BIGINT      NOT NULL,
        doctrine_id INTEGER     NOT NULL,
        fit_id      INTEGER,
        user_id     INTEGER     REFERENCES users(id) ON DELETE SET NULL,
        action      TEXT        NOT NULL,
        detail      JSONB       NOT NULL DEFAULT '{}',
        created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
      CREATE INDEX idx_doctrine_history_doctrine ON doctrine_history (doctrine_id, created_at DESC);

      -- When corp/alliance were last confirmed with ESI (login, or the
      -- periodic re-check in services/affiliation.ts).
      ALTER TABLE users ADD COLUMN affiliation_checked_at TIMESTAMPTZ;
    `,
  },
  {
    id: 5,
    name: 'fit roles',
    // A fit's role within its doctrine (DPS, Logi, E-War...): free text the
    // org's managers choose; NULL = no role.
    sql: `
      ALTER TABLE fits ADD COLUMN role TEXT
        CHECK (role IS NULL OR char_length(role) BETWEEN 1 AND 50);
    `,
  },
  {
    id: 6,
    name: 'doctrine groups',
    // Optional group above doctrines (Shield, Armor...): free text the org's
    // managers choose; NULL = ungrouped. "group" is reserved in SQL.
    sql: `
      ALTER TABLE doctrines ADD COLUMN category TEXT
        CHECK (category IS NULL OR char_length(category) BETWEEN 1 AND 50);
    `,
  },
  {
    id: 7,
    name: 'sde slots',
    // For the fit page's slot layout: which slot a module goes in, and the
    // slots a hull has (or a T3 subsystem adds). Filled by the SDE import.
    sql: `
      CREATE TABLE sde_type_slots (
        type_id INTEGER PRIMARY KEY,
        slot    TEXT NOT NULL CHECK (slot IN ('high', 'mid', 'low', 'rig', 'subsystem'))
      );
      CREATE TABLE sde_slot_counts (
        type_id INTEGER PRIMARY KEY,
        high    SMALLINT NOT NULL,
        mid     SMALLINT NOT NULL,
        low     SMALLINT NOT NULL,
        rig     SMALLINT NOT NULL
      );
    `,
  },
  {
    id: 8,
    name: 'sde dogma',
    // For the fit page's stats (a small dogma engine): attribute metadata,
    // effects with their modifiers, and the attributes and effects of the
    // types a fit can hold (ships, modules, charges, drones, implants,
    // subsystems, skills and the character). Filled by the SDE import.
    sql: `
      CREATE TABLE sde_dogma_attributes (
        id            INTEGER PRIMARY KEY,
        name          TEXT NOT NULL,
        default_value DOUBLE PRECISION NOT NULL,
        stackable     BOOLEAN NOT NULL,
        high_is_good  BOOLEAN NOT NULL
      );
      CREATE TABLE sde_dogma_effects (
        id            INTEGER PRIMARY KEY,
        name          TEXT NOT NULL,
        category      SMALLINT NOT NULL,
        duration_attr INTEGER,
        discharge_attr INTEGER,
        modifiers     JSONB NOT NULL
      );
      CREATE TABLE sde_type_dogma (
        type_id INTEGER PRIMARY KEY,
        attrs   JSONB NOT NULL,
        effects INTEGER[] NOT NULL
      );
    `,
  },
  {
    id: 9,
    name: 'sde effect ranges',
    // Which attributes give an effect's optimal range and falloff, for the
    // stats panel's "effects on target" list.
    sql: `
      ALTER TABLE sde_dogma_effects ADD COLUMN range_attr INTEGER, ADD COLUMN falloff_attr INTEGER;
    `,
  },
  {
    id: 10,
    name: 'sde fleet buffs',
    // Fleet boost (command burst) buffs: what each buff id changes and how
    // several of one id combine. Filled by the SDE import.
    sql: `
      CREATE TABLE sde_dbuffs (
        id        INTEGER PRIMARY KEY,
        aggregate TEXT NOT NULL CHECK (aggregate IN ('max', 'min')),
        operation SMALLINT NOT NULL,
        modifiers JSONB NOT NULL
      );
    `,
  },
  {
    id: 11,
    name: 'sde fighter charges',
    // A fighter's limited-charge ability (missiles, torpedoes, bombs): how
    // many charges and the rearm time per charge, for sustained fighter DPS.
    sql: `
      CREATE TABLE sde_fighter_charges (
        type_id       INTEGER PRIMARY KEY,
        charge_count  SMALLINT NOT NULL,
        rearm_seconds DOUBLE PRECISION NOT NULL
      );
    `,
  },
  {
    id: 12,
    name: 'accounts and optional items',
    // An account groups a player's characters (each still its own users row,
    // with its own tokens). Every existing character gets an account of its
    // own. fits.optional_eft: item lines a fit may carry; they don't count
    // towards its skills.
    sql: `
      CREATE TABLE accounts (
        id         SERIAL PRIMARY KEY,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
      ALTER TABLE users ADD COLUMN account_id INTEGER REFERENCES accounts(id);
      DO $$
      DECLARE r RECORD; a INTEGER;
      BEGIN
        FOR r IN SELECT id FROM users ORDER BY id LOOP
          INSERT INTO accounts DEFAULT VALUES RETURNING id INTO a;
          UPDATE users SET account_id = a WHERE id = r.id;
        END LOOP;
      END $$;
      ALTER TABLE users ALTER COLUMN account_id SET NOT NULL;
      -- A users row inserted without an account gets one of its own.
      CREATE FUNCTION users_default_account() RETURNS trigger AS $f$
      BEGIN
        IF NEW.account_id IS NULL THEN
          INSERT INTO accounts DEFAULT VALUES RETURNING id INTO NEW.account_id;
        END IF;
        RETURN NEW;
      END $f$ LANGUAGE plpgsql;
      CREATE TRIGGER users_default_account BEFORE INSERT ON users
        FOR EACH ROW EXECUTE FUNCTION users_default_account();
      CREATE INDEX idx_users_account ON users (account_id);
      -- EVE SSO's owner hash: it changes when a character is sold or
      -- transferred, and then the character must leave its old account.
      ALTER TABLE users ADD COLUMN owner_hash TEXT;
      -- Set when EVE revokes the character's token: it is signed out and
      -- must sign in again. Cleared at its next sign-in.
      ALTER TABLE users ADD COLUMN token_revoked_at TIMESTAMPTZ;
      ALTER TABLE fits ADD COLUMN optional_eft TEXT NOT NULL DEFAULT '';
    `,
  },
  {
    id: 13,
    name: 'fit versions',
    // v1 when a fit is created; every manager change to it adds one. Shown
    // with the fit and put in the name of an EFT copy or a fitting saved to
    // EVE, so pilots can tell an old copy from the current fit.
    sql: `ALTER TABLE fits ADD COLUMN version INTEGER NOT NULL DEFAULT 1;`,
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
