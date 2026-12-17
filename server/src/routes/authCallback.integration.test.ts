import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import express from 'express';
import session from 'express-session';
import request from 'supertest';

// EVE SSO's token check, faked: the next callback signs in as this character.
const sso = vi.hoisted(() => ({ characterId: 0, name: '', owner: '' }));
vi.mock('../utils/eveJwt.js', () => ({
  verifyEveAccessToken: async () => ({ sub: `CHARACTER:EVE:${sso.characterId}`, name: sso.name, owner: sso.owner, exp: 0 }),
}));

import { ensureIntegrationDb, truncateAll, seedUser } from '../test/integrationDb.js';
import { db } from '../db.js';
import { authRouter } from './auth.js';
import { config } from '../config.js';
import { SCOPE } from '../utils/scopes.js';

const dbReady = await ensureIntegrationDb();

function makeApp() {
  const app = express();
  app.use(express.json());
  app.use(session({ secret: 'test', resave: false, saveUninitialized: false }));
  app.post('/test/login', (req, res) => { req.session.userId = req.body.userId; res.json({ ok: true }); });
  app.use('/auth', authRouter);
  return app;
}

const CORP = 98000001;

describe.skipIf(!dbReady)('EVE SSO callback with accounts (integration)', () => {
  let agent: ReturnType<typeof request.agent>;
  let main: number;

  beforeEach(async () => {
    await truncateAll();
    main = await seedUser({ characterId: 5001, name: 'Main', corpId: CORP });
    await db.query(`UPDATE users SET owner_hash = 'mine' WHERE id = $1`, [main]);
    // The token exchange and ESI's public character lookup.
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      const body = url.includes('/oauth/token')
        ? { access_token: 'a.b.c', refresh_token: 'r', expires_in: 1200 }
        : { corporation_id: CORP };
      return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
    });
    agent = request.agent(makeApp());
  });
  afterEach(() => { vi.restoreAllMocks(); });

  /** Starts SSO at `start`, then comes back from EVE as the given character. */
  async function ssoAs(start: string, characterId: number, name: string, owner: string) {
    const go = await agent.get(start);
    const state = new URL(go.headers.location).searchParams.get('state');
    Object.assign(sso, { characterId, name, owner });
    return agent.get(`/auth/callback?code=c&state=${state}`);
  }

  it('adds a character to the signed-in account and keeps the active one', async () => {
    await agent.post('/test/login').send({ userId: main });
    const r = await ssoAs('/auth/add-character', 5002, 'Alt', 'mine');
    expect(r.status).toBe(302);
    expect(r.headers.location).toMatch(/\/\?added=1$/);
    const me = (await agent.get('/auth/me')).body.user;
    expect(me.characterId).toBe(5001);
    expect(me.characters.map((c: { name: string }) => c.name)).toEqual(['Main', 'Alt']);
  });

  it('refuses to add past the limit', async () => {
    await agent.post('/test/login').send({ userId: main });
    for (let i = 0; i < 19; i++) await seedUser({ characterId: 6000 + i, corpId: CORP, altOf: main });
    const r = await ssoAs('/auth/add-character', 5002, 'Alt', 'mine');
    expect(r.headers.location).toMatch(/add_error=too_many_characters$/);
  });

  it('moves a sold character to a new account and takes its rights away', async () => {
    const alt = await seedUser({ characterId: 5003, name: 'Sold', corpId: CORP, altOf: main, siteAdmin: true });
    await db.query(`UPDATE users SET owner_hash = 'mine' WHERE id = $1`, [alt]);
    await db.query(`INSERT INTO org_managers VALUES ('corp', $1, 5003)`, [CORP]);
    const r = await ssoAs('/auth/login', 5003, 'Sold', 'buyer');
    expect(r.headers.location).toMatch(/\/$/);
    const me = (await agent.get('/auth/me')).body.user;
    expect(me.characters).toEqual([{ characterId: 5003, name: 'Sold', active: true, linked: true }]);
    expect(me.siteAdmin).toBe(false);
    expect(me.managedOrgs).toEqual([]);
    const { rows } = await db.query(`SELECT count(*)::int AS n FROM users WHERE account_id = (SELECT account_id FROM users WHERE id = $1)`, [main]);
    expect(rows[0].n).toBe(1);
  });

  it('keeps an unsold character on its account, rights and all', async () => {
    await seedUser({ characterId: 5004, name: 'Kept', corpId: CORP, altOf: main });
    await db.query(`INSERT INTO org_managers VALUES ('corp', $1, 5004)`, [CORP]);
    await ssoAs('/auth/login', 5004, 'Kept', 'mine');
    const me = (await agent.get('/auth/me')).body.user;
    expect(me.characters.map((c: { name: string }) => c.name)).toEqual(['Kept', 'Main']);
    expect(me.managedOrgs).toEqual([{ kind: 'corp', id: CORP }]);
  });
});

describe.skipIf(!dbReady)('the save-fittings permission (integration)', () => {
  let agent: ReturnType<typeof request.agent>;
  let main: number;
  const cfg = config as { saveFittings: boolean };
  const scopesOf = (location: string) => new URL(location).searchParams.get('scope')!.split(' ');

  beforeEach(async () => {
    await truncateAll();
    main = await seedUser({ characterId: 5001, name: 'Main', corpId: CORP });
    await db.query(`UPDATE users SET owner_hash = 'mine' WHERE id = $1`, [main]);
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const body = String(input).includes('/oauth/token') ? { access_token: 'a.b.c', refresh_token: 'r', expires_in: 1200 } : { corporation_id: CORP };
      return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
    });
    agent = request.agent(makeApp());
  });
  afterEach(() => { vi.restoreAllMocks(); cfg.saveFittings = false; });

  it('is only ever asked for when the install allows it', async () => {
    cfg.saveFittings = false;
    expect(scopesOf((await agent.get('/auth/login?fittings=1')).headers.location)).not.toContain(SCOPE.writeFittings);
    cfg.saveFittings = true;
    expect(scopesOf((await agent.get('/auth/login')).headers.location)).not.toContain(SCOPE.writeFittings);
    expect(scopesOf((await agent.get('/auth/login?fittings=1')).headers.location)).toContain(SCOPE.writeFittings);
  });

  it('grants on the signed-in account and returns to the fit page, never elsewhere', async () => {
    cfg.saveFittings = true;
    await agent.post('/test/login').send({ userId: main });
    const go = await agent.get('/auth/grant-fittings?returnTo=/fits/12');
    expect(scopesOf(go.headers.location)).toContain(SCOPE.writeFittings);
    Object.assign(sso, { characterId: 5001, name: 'Main', owner: 'mine' });
    const back = await agent.get(`/auth/callback?code=c&state=${new URL(go.headers.location).searchParams.get('state')}`);
    expect(back.headers.location).toMatch(/\/fits\/12\?granted=1$/);
    expect((await agent.get('/auth/me')).body.user.characterId).toBe(5001);
    // An address from elsewhere is dropped.
    for (const bad of ['https://evil.example/', '//evil.example', '/fits/12/../../x', '/admin']) {
      const g = await agent.get(`/auth/grant-fittings?returnTo=${encodeURIComponent(bad)}`);
      const b = await agent.get(`/auth/callback?code=c&state=${new URL(g.headers.location).searchParams.get('state')}`);
      expect(b.headers.location).toMatch(/\/\?added=1$/);
    }
  });

  it('returns to the fit page with a reason when EVE sends no code back', async () => {
    cfg.saveFittings = true;
    await agent.post('/test/login').send({ userId: main });
    const go = await agent.get('/auth/grant-fittings?returnTo=/fits/12');
    const state = new URL(go.headers.location).searchParams.get('state');
    // A wrong state is still refused outright.
    expect((await agent.get('/auth/callback?error=invalid_scope&state=nope')).status).toBe(400);
    const back = await agent.get(`/auth/callback?error=invalid_scope&state=${state}`);
    expect(back.headers.location).toMatch(/\/fits\/12\?grant_error=1$/);
    expect((await agent.get('/auth/me')).body.user.characterId).toBe(5001); // still signed in
  });

  it('is refused when signed out or turned off', async () => {
    cfg.saveFittings = true;
    expect((await agent.get('/auth/grant-fittings?returnTo=/fits/1')).headers.location).not.toContain('login.eveonline.com');
    await agent.post('/test/login').send({ userId: main });
    cfg.saveFittings = false;
    expect((await agent.get('/auth/grant-fittings?returnTo=/fits/1')).headers.location).not.toContain('login.eveonline.com');
  });
});
