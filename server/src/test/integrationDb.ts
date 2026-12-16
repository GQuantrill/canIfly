// Shared harness for the DB-integration suites (*.integration.test.ts). Runs
// the real SQL against a throwaway *_test database (vitest.setup.ts redirects
// the pool; src/test/globalSetup.ts starts one in Docker when none is
// reachable). With CANIFLY_TEST_DB=skip there is none, ensureIntegrationDb()
// returns false and the suites skip.
import { db } from '../db.js';
import { migrate } from '../migrate.js';

// connect-pg-simple creates this lazily on first login; tests need it up front.
const SESSIONS_DDL = `
  CREATE TABLE IF NOT EXISTS sessions (
    sid    varchar      NOT NULL PRIMARY KEY,
    sess   json         NOT NULL,
    expire timestamp(6) NOT NULL
  );`;

let ready: Promise<boolean> | null = null;

export function ensureIntegrationDb(): Promise<boolean> {
  if (!ready) {
    ready = (async () => {
      try { await db.query('SELECT 1'); } catch { return false; }
      await migrate();
      await db.query(SESSIONS_DDL);
      return true;
    })();
  }
  return ready;
}

// Add each new table here, or rows leak between test cases.
const TABLES = [
  'org_managers', 'sessions', 'users',
  'sde_categories', 'sde_groups', 'sde_types', 'sde_type_skills', 'sde_skills', 'sde_meta',
];

export async function truncateAll(): Promise<void> {
  await db.query(`TRUNCATE ${TABLES.join(', ')} RESTART IDENTITY CASCADE`);
}

export interface SeedUser {
  characterId: number;
  corpId?: number | null;
  allianceId?: number | null;
  siteAdmin?: boolean;
  blocked?: boolean;
  name?: string;
}

export async function seedUser(u: SeedUser): Promise<number> {
  const { rows } = await db.query<{ id: number }>(
    `INSERT INTO users (character_id, character_name, corp_id, alliance_id, site_admin, blocked)
     VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
    [u.characterId, u.name ?? `Pilot ${u.characterId}`, u.corpId ?? null, u.allianceId ?? null,
     u.siteAdmin ?? false, u.blocked ?? false],
  );
  return rows[0].id;
}
