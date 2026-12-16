import { describe, it, expect, beforeEach } from 'vitest';
import express from 'express';
import request from 'supertest';
import { ensureIntegrationDb, truncateAll, seedUser } from '../test/integrationDb.js';
import { db } from '../db.js';
import { adminRouter } from './admin.js';

const dbReady = await ensureIntegrationDb();

// The real adminRouter (requireSiteAdmin included) behind a fake session.
// requireSiteAdmin re-reads the user from the database, so the seeded row is
// what authorises the request.
let sessionUserId = 0;
function makeApp() {
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    (req as unknown as { session: Record<string, unknown> }).session = { userId: sessionUserId };
    next();
  });
  app.use('/api/admin', adminRouter);
  return app;
}

describe.skipIf(!dbReady)('admin routes (integration)', () => {
  let app: express.Express;
  let adminId: number;

  beforeEach(async () => {
    await truncateAll();
    adminId = await seedUser({ characterId: 777, siteAdmin: true });
    sessionUserId = adminId;
    app = makeApp();
  });

  it('refuses a request with no session', async () => {
    sessionUserId = 0;
    expect((await request(app).get('/api/admin/users')).status).toBe(401);
  });

  it('refuses a pilot who is not a site admin', async () => {
    sessionUserId = await seedUser({ characterId: 12 });
    expect((await request(app).get('/api/admin/users')).status).toBe(403);
  });

  it('refuses a blocked site admin', async () => {
    sessionUserId = await seedUser({ characterId: 13, siteAdmin: true, blocked: true });
    expect((await request(app).get('/api/admin/users')).status).toBe(401);
  });

  it('lists users', async () => {
    await seedUser({ characterId: 12, corpId: 98000001 });
    const res = await request(app).get('/api/admin/users');
    expect(res.status).toBe(200);
    expect(res.body.users.map((u: { characterId: number }) => u.characterId).sort()).toEqual([12, 777]);
  });

  it('blocks a user, but not themselves', async () => {
    const other = await seedUser({ characterId: 12 });
    expect((await request(app).patch(`/api/admin/users/${other}`).send({ blocked: true })).status).toBe(200);
    const { rows } = await db.query('SELECT blocked FROM users WHERE id = $1', [other]);
    expect(rows[0].blocked).toBe(true);
    expect((await request(app).patch(`/api/admin/users/${adminId}`).send({ blocked: true })).status).toBe(409);
  });

  it('rejects a bad body', async () => {
    const other = await seedUser({ characterId: 12 });
    expect((await request(app).patch(`/api/admin/users/${other}`).send({ siteAdmin: 'yes' })).status).toBe(400);
  });

  it('adds, lists and removes an org manager', async () => {
    const add = await request(app).post('/api/admin/org-managers').send({ orgKind: 'corp', orgId: 98000001, characterId: 12 });
    expect(add.status).toBe(201);
    const list = await request(app).get('/api/admin/org-managers');
    expect(list.body.managers).toEqual([expect.objectContaining({ orgKind: 'corp', orgId: '98000001', characterId: '12' })]);
    expect((await request(app).delete('/api/admin/org-managers/corp/98000001/12')).status).toBe(200);
    expect((await request(app).get('/api/admin/org-managers')).body.managers).toEqual([]);
  });

  it('rejects an org manager with a bad org kind', async () => {
    const res = await request(app).post('/api/admin/org-managers').send({ orgKind: 'fleet', orgId: 1, characterId: 12 });
    expect(res.status).toBe(400);
  });
});

describe.skipIf(!dbReady)('admin SDE status (integration)', () => {
  it('shows the installed build to site admins only', async () => {
    await truncateAll();
    const admin = await seedUser({ characterId: 777, siteAdmin: true });
    await db.query(`INSERT INTO sde_meta (key, value) VALUES ('sde_version', '3851707')`);
    sessionUserId = admin;
    const res = await request(makeApp()).get('/api/admin/sde');
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ version: '3851707', autoUpdate: true, checkUtc: '11:30', running: false });
    sessionUserId = await seedUser({ characterId: 12 });
    expect((await request(makeApp()).get('/api/admin/sde')).status).toBe(403);
    expect((await request(makeApp()).post('/api/admin/sde/check')).status).toBe(403);
  });
});
