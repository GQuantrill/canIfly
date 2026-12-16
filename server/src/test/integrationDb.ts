// Shared harness for the DB-integration suites (*.integration.test.ts). Runs
// the real SQL against a throwaway *_test database (vitest.setup.ts redirects
// the pool; src/test/globalSetup.ts starts one in Docker when none is
// reachable). With CANIFLY_TEST_DB=skip there is none, ensureIntegrationDb()
// returns false and the suites skip.
import { db } from '../db.js';
import { migrate } from '../migrate.js';
import { clearAffiliationFailures } from '../services/affiliation.js';
import { clearTokenChecks } from '../services/access.js';
import { clearFitCheckCache } from '../services/fitCheck.js';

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
  'fit_skill_levels', 'fits', 'doctrines', 'org_managers', 'sessions', 'users', 'accounts',
  'sde_categories', 'sde_groups', 'sde_types', 'sde_type_skills', 'sde_skills', 'sde_meta',
  'sde_alpha_caps', 'sde_fighter_charges', 'sde_dbuffs', 'sde_type_dogma', 'sde_dogma_effects', 'sde_dogma_attributes', 'sde_type_slots', 'sde_slot_counts', 'doctrine_history',
];

export async function truncateAll(): Promise<void> {
  await db.query(`TRUNCATE ${TABLES.join(', ')} RESTART IDENTITY CASCADE`);
  clearAffiliationFailures();
  clearTokenChecks();
  clearFitCheckCache();
}

export interface SeedUser {
  /** Put this character on the same account as this users row. */
  altOf?: number;
  characterId: number;
  corpId?: number | null;
  allianceId?: number | null;
  siteAdmin?: boolean;
  blocked?: boolean;
  name?: string;
}

export async function seedUser(u: SeedUser): Promise<number> {
  const { rows } = await db.query<{ id: number }>(
    `INSERT INTO users (character_id, character_name, corp_id, alliance_id, site_admin, blocked, affiliation_checked_at, account_id)
     VALUES ($1, $2, $3, $4, $5, $6, NOW(), (SELECT account_id FROM users WHERE id = $7)) RETURNING id`,
    [u.characterId, u.name ?? `Pilot ${u.characterId}`, u.corpId ?? null, u.allianceId ?? null,
     u.siteAdmin ?? false, u.blocked ?? false, u.altOf ?? null],
  );
  return rows[0].id;
}

// Ship 587 needs Minmatar Frigate (3329) 1 -> Spaceship Command (3327) 1.
// The gun 2873 needs Small Projectile Turret (3301) 2 -> Gunnery (3300) 1.
// The drone 2488 needs Drones (3436) 1. The cargo junk needs nothing counted.
// Cybernetics (3411) is needed only by the implant 13209 (category 20).
export async function seedMiniSde(): Promise<void> {
  await db.query(`INSERT INTO sde_categories VALUES (20,'Implant',true),(4,'Material',true),(6,'Ship',true),(7,'Module',true),(8,'Charge',true),(16,'Skill',true),(18,'Drone',true)`);
  await db.query(`INSERT INTO sde_groups VALUES (25,6,'Frigate',true),(55,7,'Projectile Weapon',true),(83,8,'Projectile Ammo',true),
    (257,16,'Spaceship Command',true),(255,16,'Gunnery',true),(273,16,'Drones',true),(100,18,'Combat Drone',true),(23,4,'Livestock',true),(60,7,'Damage Control',true),
    (300,20,'Cyberimplant',true)`);
  await db.query(`INSERT INTO sde_types (id, group_id, name, published) VALUES
    (587,25,'Rifter',true),(2873,55,'200mm AutoCannon II',true),(12608,83,'Hail S',true),(2488,100,'Warrior II',true),
    (2046,60,'Damage Control II',true),(17765,23,'Exotic Dancers, Male',true),
    (3329,257,'Minmatar Frigate',true),(3327,257,'Spaceship Command',true),(3301,255,'Small Projectile Turret',true),
    (3300,255,'Gunnery',true),(3436,273,'Drones',true),(999001,25,'Rifter',false),
    (3411,257,'Cybernetics',true),(13209,300,'Test Implant',true)`);
  await db.query(`INSERT INTO sde_skills VALUES (3329,2,167,168),(3327,1,167,168),(3301,1,167,168),(3300,1,167,168),(3436,1,166,167),(3411,3,165,166)`);
  await db.query(`INSERT INTO sde_type_skills VALUES (587,3329,1),(3329,3327,1),(2873,3301,2),(3301,3300,1),(2488,3436,1),(17765,3300,5),(13209,3411,1)`);
  await db.query(`INSERT INTO sde_type_slots VALUES (2873, 'high'), (2046, 'low')`);
  await db.query(`INSERT INTO sde_slot_counts VALUES (587, 3, 3, 4, 3)`);
  await db.query(`INSERT INTO sde_meta (key, value) VALUES ('sde_version', '1')`);
}

