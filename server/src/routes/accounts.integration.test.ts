import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { encryptToken } from '../utils/tokenCrypto.js';
import express from 'express';
import session from 'express-session';
import request from 'supertest';
import { ensureIntegrationDb, truncateAll, seedUser, seedMiniSde } from '../test/integrationDb.js';
import { db } from '../db.js';
import { doctrinesRouter } from './doctrines.js';
import { authRouter } from './auth.js';
import { adminRouter } from './admin.js';

const dbReady = await ensureIntegrationDb();

// A real (memory) session, so switching characters can regenerate it. A
// test-only route signs in as a users row.
function makeApp() {
  const app = express();
  app.use(express.json());
  app.use(session({ secret: 'test', resave: false, saveUninitialized: false }));
  app.post('/test/login', (req, res) => { req.session.userId = req.body.userId; res.json({ ok: true }); });
  app.use('/auth', authRouter);
  app.use('/api/doctrines', doctrinesRouter);
  app.use('/api/admin', adminRouter);
  return app;
}

const CORP_A = 98000001, CORP_B = 98000002;

describe.skipIf(!dbReady)('accounts with several characters (integration)', () => {
  let main: number, alt: number, other: number;
  let agent: ReturnType<typeof request.agent>;

  beforeEach(async () => {
    await truncateAll();
    await seedMiniSde();
    main = await seedUser({ characterId: 4001, name: 'Main', corpId: CORP_A });
    alt = await seedUser({ characterId: 4002, name: 'Alt', corpId: CORP_B, altOf: main });
    other = await seedUser({ characterId: 4003, name: 'Other', corpId: CORP_B });
    // Characters signed in through EVE have a token; an alt needs one to count.
    await db.query(`UPDATE users SET access_token = $1, refresh_token = $2, token_expires_at = NOW() + interval '1 hour'`,
      [encryptToken('access'), encryptToken('refresh')]);
    // Nothing here may reach EVE: a token check would need the network.
    vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('no network in tests'));
    // The alt manages corp B; nobody on the account manages corp A.
    await db.query(`INSERT INTO org_managers VALUES ('corp', $1, 4002), ('corp', $2, 4003)`, [CORP_B, CORP_A]);
    agent = request.agent(makeApp());
    await agent.post('/test/login').send({ userId: main });
  });

  afterEach(() => { vi.restoreAllMocks(); });

  it('lists the characters, active first, and reads every character\'s orgs', async () => {
    const me = (await agent.get('/auth/me')).body.user;
    expect(me.characterId).toBe(4001);
    expect(me.characters).toEqual([
      { characterId: 4001, name: 'Main', active: true, linked: true },
      { characterId: 4002, name: 'Alt', active: false, linked: true },
    ]);
    expect(me.managedOrgs).toEqual([{ kind: 'corp', id: CORP_B }]);
    const list = (await agent.get('/api/doctrines')).body;
    expect(list.orgs.map((o: { id: number; canManage: boolean }) => [o.id, o.canManage]))
      .toEqual([[CORP_A, false], [CORP_B, true]]);
  });

  it('manages through the alt, and history names the alt', async () => {
    const r = await agent.post('/api/doctrines').send({ orgKind: 'corp', orgId: CORP_B, name: 'Alt doctrine' });
    expect(r.status).toBe(201);
    expect((await agent.post('/api/doctrines').send({ orgKind: 'corp', orgId: CORP_A, name: 'No' })).status).toBe(403);
    const { rows } = await db.query(`SELECT user_id FROM doctrine_history WHERE doctrine_id = $1`, [r.body.id]);
    expect(rows).toEqual([{ user_id: alt }]);
  });

  it('switches only to characters on the same account', async () => {
    expect((await agent.post('/auth/switch-character').send({ characterId: 4003 })).status).toBe(404);
    expect((await agent.post('/auth/switch-character').send({ characterId: '4002' })).status).toBe(404);
    expect((await agent.post('/auth/switch-character').send({ characterId: 4002 })).status).toBe(200);
    const me = (await agent.get('/auth/me')).body.user;
    expect(me.characterId).toBe(4002);
    expect(me.characters[0]).toEqual({ characterId: 4002, name: 'Alt', active: true, linked: true });
  });

  it('removes an alt (not the active one), which takes its orgs away', async () => {
    const doc = (await agent.post('/api/doctrines').send({ orgKind: 'corp', orgId: CORP_B, name: 'B' })).body.id;
    expect((await agent.post('/auth/remove-character').send({ characterId: 4001 })).body.error).toBe('active_character');
    expect((await agent.post('/auth/remove-character').send({ characterId: 4003 })).status).toBe(404);
    expect((await agent.post('/auth/remove-character').send({ characterId: 4002 })).status).toBe(200);
    expect((await agent.get('/auth/me')).body.user.characters).toHaveLength(1);
    expect((await agent.get(`/api/doctrines/${doc}`)).status).toBe(404);
    const { rows } = await db.query(`SELECT count(DISTINCT account_id)::int AS n FROM users WHERE id IN ($1, $2)`, [main, alt]);
    expect(rows[0].n).toBe(2);
  });

  it('ignores a blocked alt, and signs out a blocked active character', async () => {
    await db.query(`UPDATE users SET blocked = true WHERE id = $1`, [alt]);
    expect((await agent.get('/auth/me')).body.user.characters).toHaveLength(1);
    expect((await agent.get('/api/doctrines')).body.orgs.map((o: { id: number }) => o.id)).toEqual([CORP_A]);
    expect((await agent.post('/auth/switch-character').send({ characterId: 4002 })).status).toBe(404);
    await db.query(`UPDATE users SET blocked = true WHERE id = $1`, [main]);
    expect((await agent.get('/api/doctrines')).status).toBe(401);
    expect(other).toBeGreaterThan(0);
  });

  it('starts adding a character only when signed in', async () => {
    const r = await agent.get('/auth/add-character');
    expect(r.status).toBe(302);
    expect(r.headers.location).toMatch(/^https:\/\/login\.eveonline\.com\/v2\/oauth\/authorize\?/);
    const anon = await request(makeApp()).get('/auth/add-character');
    expect(anon.status).toBe(302);
    expect(anon.headers.location).not.toMatch(/eveonline/);
  });

  it('lists an alt whose EVE token was revoked, but it grants nothing and can\'t be switched to', async () => {
    await db.query(`UPDATE users SET refresh_token = NULL WHERE id = $1`, [alt]);
    const me = (await agent.get('/auth/me')).body.user;
    expect(me.characters[1]).toEqual({ characterId: 4002, name: 'Alt', active: false, linked: false });
    expect(me.managedOrgs).toEqual([]);
    expect((await agent.get('/api/doctrines')).body.orgs.map((o: { id: number }) => o.id)).toEqual([CORP_A]);
    expect((await agent.post('/api/doctrines').send({ orgKind: 'corp', orgId: CORP_B, name: 'X' })).status).toBe(403);
    expect((await agent.post('/auth/switch-character').send({ characterId: 4002 })).body.error).toBe('relogin_needed');
  });

  it('ends a session whose character has moved to another account', async () => {
    await db.query(`UPDATE users SET site_admin = true WHERE id = $1`, [main]);
    expect((await agent.get('/api/admin/users')).status).toBe(200);
    // The character is sold and the buyer signs in with it: it lands elsewhere.
    const { rows: [a] } = await db.query(`INSERT INTO accounts DEFAULT VALUES RETURNING id`);
    await db.query(`UPDATE users SET account_id = $2 WHERE id = $1`, [main, a.id]);
    expect((await agent.get('/auth/me')).body.user).toBeNull();
    expect((await agent.get('/api/doctrines')).status).toBe(401);
    expect((await agent.get('/api/admin/users')).status).toBe(401);
  });

  it('signs out a character whose EVE token was revoked', async () => {
    await db.query(`UPDATE users SET token_revoked_at = NOW() WHERE id = $1`, [main]);
    expect((await agent.get('/api/doctrines')).status).toBe(401);
    expect((await agent.get('/auth/me')).body.user).toBeNull();
  });

  it('gives each new user an account of its own', async () => {
    const { rows } = await db.query(`SELECT count(DISTINCT account_id)::int AS n, count(*)::int AS users FROM users`);
    expect(rows[0]).toEqual({ n: 2, users: 3 });
  });
});
