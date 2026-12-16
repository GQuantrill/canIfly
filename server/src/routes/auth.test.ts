import { describe, it, expect, vi, beforeEach } from 'vitest';
import express from 'express';
import request from 'supertest';

const state = vi.hoisted(() => ({ over: {} as Record<string, unknown> }));
vi.mock('../config.js', async (importActual) => {
  const base = (await importActual<typeof import('../config.js')>()).config as Record<string, unknown>;
  return { config: new Proxy({}, { get: (_t, k: string) => (k in state.over ? state.over[k] : base[k]) }) };
});

import { authRouter } from './auth.js';
import { chooseAccount, isLoginPermitted } from '../services/access.js';

function makeApp(session: Record<string, unknown>) {
  const app = express();
  app.use((req, _res, next) => {
    (req as unknown as { session: Record<string, unknown> }).session = {
      ...session,
      save: (cb: (e?: Error) => void) => cb(),
      destroy: (cb: () => void) => cb(),
    };
    next();
  });
  app.use('/auth', authRouter);
  return app;
}

beforeEach(() => { state.over = {}; });

describe('/auth/callback', () => {
  it('refuses a callback with no stored state', async () => {
    const res = await request(makeApp({})).get('/auth/callback?code=x&state=y');
    expect(res.status).toBe(400);
  });

  it('refuses a callback whose state does not match', async () => {
    const res = await request(makeApp({ oauthState: 'abc' })).get('/auth/callback?code=x&state=abd');
    expect(res.status).toBe(400);
  });
});

describe('/auth/login', () => {
  it('redirects to EVE SSO with a state and the skill scopes', async () => {
    const res = await request(makeApp({})).get('/auth/login');
    expect(res.status).toBe(302);
    const url = new URL(res.headers.location);
    expect(url.host).toBe('login.eveonline.com');
    expect(url.searchParams.get('state')).toMatch(/^[0-9a-f]{64}$/);
    expect(url.searchParams.get('scope')).toContain('esi-skills.read_skills.v1');
  });
});

describe('/auth/me', () => {
  it('answers null with no session', async () => {
    const res = await request(makeApp({})).get('/auth/me');
    expect(res.body).toEqual({ user: null });
  });
});

describe('isLoginPermitted', () => {
  const pilot = { characterId: 5, corpId: 10, allianceId: 20 };
  it('admits everyone when no allow-list is set', () => {
    state.over = { restricted: false };
    expect(isLoginPermitted(pilot)).toBe(true);
  });
  it('admits only listed corps and alliances when one is set', () => {
    state.over = { restricted: true, accessCorpIds: [11], accessAllianceIds: [20], adminCharId: 1 };
    expect(isLoginPermitted(pilot)).toBe(true);
    expect(isLoginPermitted({ ...pilot, allianceId: null })).toBe(false);
    expect(isLoginPermitted({ characterId: 1, corpId: null, allianceId: null })).toBe(true);
  });
});

describe('chooseAccount', () => {
  it('adds to the asking account, keeps an owner\'s account, and detaches a sold character', () => {
    expect(chooseAccount(7, { account_id: 3, owner_hash: 'a' }, 'b')).toBe(7);
    expect(chooseAccount(null, undefined, 'a')).toBe('new');
    expect(chooseAccount(null, { account_id: 3, owner_hash: 'a' }, 'a')).toBe(3);
    expect(chooseAccount(null, { account_id: 3, owner_hash: null }, 'a')).toBe(3); // signed in before hashes were kept
    expect(chooseAccount(null, { account_id: 3, owner_hash: 'a' }, null)).toBe(3);
    expect(chooseAccount(null, { account_id: 3, owner_hash: 'a' }, 'b')).toBe('new'); // changed hands
  });
});
