import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import express from 'express';
import request from 'supertest';
import { ensureIntegrationDb, truncateAll, seedUser } from '../test/integrationDb.js';
import { db } from '../db.js';
import { config } from '../config.js';
import { doctrinesRouter } from './doctrines.js';
import { authRouter } from './auth.js';

const dbReady = await ensureIntegrationDb();

const ALLOWED = 98000001, ELSEWHERE = 98000002;

// A single-org install (ACCESS_CORP_IDS set). config is read on each call, so
// the test switches the allow-list on here and restores it afterwards.
let sessionUserId = 0;
let destroyed = false;
function makeApp() {
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    (req as unknown as { session: Record<string, unknown> }).session = {
      userId: sessionUserId,
      destroy: (cb: () => void) => { destroyed = true; cb(); },
    };
    next();
  });
  app.use('/auth', authRouter);
  app.use('/api/doctrines', doctrinesRouter);
  return app;
}

describe.skipIf(!dbReady)('single-org install: pilot leaves the allowed corp (integration)', () => {
  const saved = { restricted: config.restricted, accessCorpIds: config.accessCorpIds };
  let pilotId: number;

  beforeEach(async () => {
    await truncateAll();
    Object.assign(config, { restricted: true, accessCorpIds: [ALLOWED] });
    destroyed = false;
    pilotId = await seedUser({ characterId: 7001, corpId: ALLOWED });
    sessionUserId = pilotId;
    // ESI affiliation now says the pilot is in another corp.
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (url) => String(url).endsWith('/characters/affiliation/')
      ? new Response(JSON.stringify([{ character_id: 7001, corporation_id: ELSEWHERE }]), { status: 200 })
      : new Response('[]', { status: 200 }));
  });
  afterEach(() => {
    Object.assign(config, saved);
    vi.restoreAllMocks();
  });

  it('keeps access while the stored corp is fresh and allowed', async () => {
    expect((await request(makeApp()).get('/api/doctrines')).status).toBe(200);
    expect((await request(makeApp()).get('/auth/me')).body.user).toMatchObject({ characterId: 7001 });
  });

  it('refuses doctrine routes once the re-check finds another corp', async () => {
    await db.query(`UPDATE users SET affiliation_checked_at = NOW() - interval '1 hour' WHERE id = $1`, [pilotId]);
    const res = await request(makeApp()).get('/api/doctrines');
    expect(res.status).toBe(401);
    expect(res.body.error).toBe('not_permitted');
  });

  it('signs the pilot out on /auth/me once the re-check finds another corp', async () => {
    await db.query(`UPDATE users SET affiliation_checked_at = NOW() - interval '1 hour' WHERE id = $1`, [pilotId]);
    const res = await request(makeApp()).get('/auth/me');
    expect(res.body).toEqual({ user: null });
    expect(destroyed).toBe(true);
  });

  it('never locks out ADMIN_CHAR_ID', async () => {
    const savedAdmin = config.adminCharId;
    Object.assign(config, { adminCharId: 7001 });
    try {
      await db.query(`UPDATE users SET affiliation_checked_at = NOW() - interval '1 hour' WHERE id = $1`, [pilotId]);
      expect((await request(makeApp()).get('/auth/me')).body.user).toMatchObject({ characterId: 7001 });
    } finally {
      Object.assign(config, { adminCharId: savedAdmin });
    }
  });
});
