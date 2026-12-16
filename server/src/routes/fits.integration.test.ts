import { describe, it, expect, beforeEach } from 'vitest';
import express from 'express';
import request from 'supertest';
import { ensureIntegrationDb, truncateAll, seedMiniSde as seedSde } from '../test/integrationDb.js';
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

describe.skipIf(!dbReady)('GET /api/fits/skills (integration)', () => {
  it('lists published skills by name', async () => {
    await truncateAll();
    await seedSde();
    sessionUserId = 1;
    const res = await request(makeApp()).get('/api/fits/skills');
    expect(res.status).toBe(200);
    expect(res.body.skills.map((s: { name: string }) => s.name)).toEqual(
      ['Cybernetics', 'Drones', 'Gunnery', 'Minmatar Frigate', 'Small Projectile Turret', 'Spaceship Command']);
  });
});

describe.skipIf(!dbReady)('implants (integration)', () => {
  it('count towards the minimum skills', async () => {
    await truncateAll();
    await seedSde();
    sessionUserId = 1;
    const res = await request(makeApp()).post('/api/fits/parse').send({ eft: '[Rifter, x]\n\nTest Implant' });
    expect(res.body.items).toEqual([expect.objectContaining({ name: 'Test Implant', countsForSkills: true })]);
    expect(res.body.skills.map((s: { name: string }) => s.name)).toContain('Cybernetics');
  });
});

describe.skipIf(!dbReady)('drone bay and cargo (integration)', () => {
  const parse = async (eft: string) => {
    const res = await request(makeApp()).post('/api/fits/parse').send({ eft });
    const counts = Object.fromEntries(res.body.items.map((i: { name: string; countsForSkills: boolean }) => [i.name, i.countsForSkills]));
    return { counts, skills: res.body.skills.map((s: { name: string }) => s.name) as string[] };
  };
  beforeEach(async () => {
    await truncateAll();
    await seedSde();
    sessionUserId = 1;
  });

  it('counts the drone bay and cargo ammo, not cargo spares', async () => {
    const r = await parse('[Rifter, x]\n\n\nWarrior II x2\n\n\n200mm AutoCannon II x1\nTest Implant x1\nHail S x100');
    expect(r.counts).toEqual({ 'Warrior II': true, '200mm AutoCannon II': false, 'Test Implant': false, 'Hail S': true });
    expect(r.skills).toContain('Drones');
    expect(r.skills).not.toContain('Small Projectile Turret');
    expect(r.skills).not.toContain('Cybernetics');
  });

  it('treats drones mixed into cargo as cargo', async () => {
    const r = await parse('[Rifter, x]\n\nWarrior II x1\nDamage Control II x1');
    expect(r.counts).toEqual({ 'Warrior II': false, 'Damage Control II': false });
    expect(r.skills).not.toContain('Drones');
  });

  it('counts a module that is both fitted and carried as a spare', async () => {
    const r = await parse('[Rifter, x]\n200mm AutoCannon II, Hail S\n\n200mm AutoCannon II x1');
    expect(r.counts).toEqual({ '200mm AutoCannon II': true, 'Hail S': true });
    expect(r.skills).toContain('Small Projectile Turret');
  });
});
