import { describe, it, expect, beforeEach } from 'vitest';
import express from 'express';
import request from 'supertest';
import { ensureIntegrationDb, truncateAll } from '../test/integrationDb.js';
import { db } from '../db.js';
import { fitsRouter } from './fits.js';

const dbReady = await ensureIntegrationDb();

let sessionUserId = 0;
function makeApp() {
  const app = express();
  app.use(express.json({ limit: '1mb' }));
  app.use((req, _res, next) => {
    (req as unknown as { session: Record<string, unknown> }).session = { userId: sessionUserId };
    next();
  });
  app.use('/api/fits', fitsRouter);
  return app;
}

// Ship 587 needs Minmatar Frigate (3329) 1 -> Spaceship Command (3327) 1.
// The gun 2873 needs Small Projectile Turret (3301) 2 -> Gunnery (3300) 1.
// The drone 2488 needs Drones (3436) 1. The cargo junk needs nothing counted.
async function seedSde() {
  await db.query(`INSERT INTO sde_categories VALUES (4,'Material',true),(6,'Ship',true),(7,'Module',true),(8,'Charge',true),(16,'Skill',true),(18,'Drone',true)`);
  await db.query(`INSERT INTO sde_groups VALUES (25,6,'Frigate',true),(55,7,'Projectile Weapon',true),(83,8,'Projectile Ammo',true),
    (257,16,'Spaceship Command',true),(255,16,'Gunnery',true),(273,16,'Drones',true),(100,18,'Combat Drone',true),(23,4,'Livestock',true),(60,7,'Damage Control',true)`);
  await db.query(`INSERT INTO sde_types (id, group_id, name, published) VALUES
    (587,25,'Rifter',true),(2873,55,'200mm AutoCannon II',true),(12608,83,'Hail S',true),(2488,100,'Warrior II',true),
    (2046,60,'Damage Control II',true),(17765,23,'Exotic Dancers, Male',true),
    (3329,257,'Minmatar Frigate',true),(3327,257,'Spaceship Command',true),(3301,255,'Small Projectile Turret',true),
    (3300,255,'Gunnery',true),(3436,273,'Drones',true),(999001,25,'Rifter',false)`);
  await db.query(`INSERT INTO sde_type_skills VALUES (587,3329,1),(3329,3327,1),(2873,3301,2),(3301,3300,1),(2488,3436,1),(17765,3300,5)`);
  await db.query(`INSERT INTO sde_meta (key, value) VALUES ('sde_version', '1')`);
}

describe.skipIf(!dbReady)('POST /api/fits/parse (integration)', () => {
  let app: express.Express;
  beforeEach(async () => {
    await truncateAll();
    sessionUserId = 1;
    app = makeApp();
  });

  it('needs a session', async () => {
    sessionUserId = 0;
    expect((await request(app).post('/api/fits/parse').send({ eft: '[Rifter, x]' })).status).toBe(401);
  });

  it('says so when no SDE is imported', async () => {
    const res = await request(app).post('/api/fits/parse').send({ eft: '[Rifter, x]' });
    expect(res.status).toBe(503);
    expect(res.body.error).toBe('sde_missing');
  });

  it('resolves items, reports unknown lines and computes minimum skills', async () => {
    await seedSde();
    const eft = [
      '[rifter, Test]', 'Damage Control II', '', '200mm AutoCannon II, Hail S', '200mm AutoCannon II, Bogus Ammo',
      'Not A Module', '', 'Warrior II x3', '', 'Hail S x500', 'Exotic Dancers, Male x2',
    ].join('\n');
    const res = await request(app).post('/api/fits/parse').send({ eft });
    expect(res.status).toBe(200);
    expect(res.body.ship).toEqual({ typeId: 587, name: 'Rifter' }); // published wins over 999001
    expect(res.body.fitName).toBe('Test');
    const items = Object.fromEntries(res.body.items.map((i: { name: string; qty: number }) => [i.name, i.qty]));
    expect(items).toEqual({ 'Damage Control II': 1, '200mm AutoCannon II': 2, 'Hail S': 501, 'Warrior II': 3, 'Exotic Dancers, Male': 2 });
    expect(res.body.unknown).toEqual([
      { lineNo: 5, text: 'Bogus Ammo', reason: 'unknown_charge' },
      { lineNo: 6, text: 'Not A Module', reason: 'unknown_item' },
    ]);
    // Cargo junk (category 4) adds no requirement: Gunnery stays at 1, not 5.
    expect(res.body.skills).toEqual([
      { skillId: 3436, name: 'Drones', level: 1 },
      { skillId: 3300, name: 'Gunnery', level: 1 },
      { skillId: 3329, name: 'Minmatar Frigate', level: 1 },
      { skillId: 3301, name: 'Small Projectile Turret', level: 2 },
      { skillId: 3327, name: 'Spaceship Command', level: 1 },
    ]);
  });

  it('rejects an unknown ship, a non-ship, and bad input', async () => {
    await seedSde();
    const post = (eft: unknown) => request(app).post('/api/fits/parse').send({ eft });
    expect((await post('[Titan of Doom, x]')).body).toEqual({ error: 'unknown_ship', detail: 'Titan of Doom' });
    expect((await post('[Hail S, x]')).status).toBe(422);
    expect((await post('Rifter')).body.error).toBe('no_header');
    expect((await post(42)).status).toBe(400);
    expect((await post('[Rifter, x]\n' + 'a'.repeat(30_000))).status).toBe(413);
  });
});
