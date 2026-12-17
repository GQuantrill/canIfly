import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import express from 'express';
import request from 'supertest';
import { ensureIntegrationDb, truncateAll, seedUser, seedMiniSde } from '../test/integrationDb.js';
import { db } from '../db.js';
import { doctrinesRouter } from './doctrines.js';
import { clearOrgNameCache } from '../services/orgNames.js';

const dbReady = await ensureIntegrationDb();

let sessionUserId = 0;
function makeApp() {
  const app = express();
  app.use(express.json({ limit: '1mb' }));
  app.use((req, _res, next) => {
    (req as unknown as { session: Record<string, unknown> }).session = { userId: sessionUserId };
    next();
  });
  app.use('/api/doctrines', doctrinesRouter);
  return app;
}

const CORP = 98000001, ALLIANCE = 99000001, OTHER_CORP = 98000002;
const RIFTER = `[Rifter, Fleet Rifter]\nDamage Control II\n\n200mm AutoCannon II, Hail S\n\nWarrior II x2`;
const RIFTER_NO_DRONES = `[Rifter, Fleet Rifter]\nDamage Control II\n\n200mm AutoCannon II, Hail S`;

describe.skipIf(!dbReady)('doctrine routes (integration)', () => {
  let app: express.Express;
  let manager: number, member: number, outsider: number, allyMember: number;

  beforeEach(async () => {
    await truncateAll();
    await seedMiniSde();
    manager = await seedUser({ characterId: 1001, corpId: CORP, allianceId: ALLIANCE });
    member = await seedUser({ characterId: 1002, corpId: CORP, allianceId: ALLIANCE });
    outsider = await seedUser({ characterId: 1003, corpId: OTHER_CORP });
    allyMember = await seedUser({ characterId: 1004, corpId: OTHER_CORP, allianceId: ALLIANCE });
    await db.query(`INSERT INTO org_managers (org_kind, org_id, character_id) VALUES ('corp', $1, 1001)`, [CORP]);
    sessionUserId = manager;
    app = makeApp();
    clearOrgNameCache();
    // ESI /universe/names/: names every id it's asked for.
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (_url, init) => {
      const ids = JSON.parse(String(init?.body ?? '[]')) as number[];
      return new Response(JSON.stringify(ids.map((id) => ({ id, name: `Org ${id}`, category: 'corporation' }))), { status: 200 });
    });
  });
  afterEach(() => { vi.restoreAllMocks(); });

  const as = (userId: number) => { sessionUserId = userId; return request(app); };
  async function makeDoctrine(name = 'Rifters', orgKind = 'corp', orgId = CORP): Promise<number> {
    const res = await as(manager).post('/api/doctrines').send({ orgKind, orgId, name });
    expect(res.status).toBe(201);
    return res.body.id;
  }
  async function makeFit(doctrineId: number, eft = RIFTER): Promise<number> {
    const res = await as(manager).post(`/api/doctrines/${doctrineId}/fits`).send({ eft });
    expect(res.status).toBe(201);
    return res.body.id;
  }

  it('needs a session, and refuses a blocked pilot', async () => {
    expect((await as(0).get('/api/doctrines')).status).toBe(401);
    const blocked = await seedUser({ characterId: 1005, corpId: CORP, blocked: true });
    expect((await as(blocked).get('/api/doctrines')).status).toBe(401);
  });

  it('lets only a manager of that org create a doctrine', async () => {
    const body = { orgKind: 'corp', orgId: CORP, name: 'Rifters' };
    expect((await as(member).post('/api/doctrines').send(body)).status).toBe(403);
    expect((await as(manager).post('/api/doctrines').send({ ...body, orgId: OTHER_CORP })).status).toBe(403);
    // A manager of an alliance they've left can't either: managedOrgs is current-membership only.
    await db.query(`INSERT INTO org_managers VALUES ('alliance', 99000009, 1001)`);
    expect((await as(manager).post('/api/doctrines').send({ ...body, orgKind: 'alliance', orgId: 99000009 })).status).toBe(403);
    expect((await as(manager).post('/api/doctrines').send(body)).status).toBe(201);
    expect((await as(manager).post('/api/doctrines').send({ ...body, name: 'rifters ' })).body.error).toBe('name_taken');
    expect((await as(manager).post('/api/doctrines').send({ ...body, name: '' })).status).toBe(400);
    expect((await as(manager).post('/api/doctrines').send({ ...body, name: 'x'.repeat(101) })).status).toBe(400);
  });

  it('shows corp doctrines to corp members only, alliance doctrines to the alliance', async () => {
    const corpDoc = await makeDoctrine('Corp Rifters');
    await db.query(`INSERT INTO org_managers VALUES ('alliance', $1, 1001)`, [ALLIANCE]);
    const allyDoc = await makeDoctrine('Alliance Rifters', 'alliance', ALLIANCE);
    await makeFit(corpDoc);

    const list = await as(member).get('/api/doctrines');
    expect(list.body.doctrines.map((d: { name: string }) => d.name)).toEqual(['Alliance Rifters', 'Corp Rifters']);
    expect(list.body.doctrines[1].fits).toEqual([{ id: expect.any(Number), name: 'Fleet Rifter', role: null, shipTypeId: 587, shipName: 'Rifter', shipGroup: 'Frigate' }]);
    expect(list.body.orgs.every((o: { canManage: boolean }) => !o.canManage)).toBe(true);
    expect(list.body.orgs.map((o: { name: string }) => o.name).sort()).toEqual([`Org ${CORP}`, `Org ${ALLIANCE}`]);

    expect((await as(allyMember).get('/api/doctrines')).body.doctrines.map((d: { id: number }) => d.id)).toEqual([allyDoc]);
    expect((await as(allyMember).get(`/api/doctrines/${corpDoc}`)).status).toBe(404);
    expect((await as(outsider).get('/api/doctrines')).body.doctrines).toEqual([]);
    expect((await as(outsider).get(`/api/doctrines/${allyDoc}`)).status).toBe(404);
    expect((await as(member).get(`/api/doctrines/${corpDoc}`)).body).toMatchObject({ name: 'Corp Rifters', canManage: false });
  });

  it('stops managing when the pilot leaves the corp', async () => {
    const doc = await makeDoctrine();
    await db.query(`UPDATE users SET corp_id = $2, alliance_id = NULL WHERE id = $1`, [manager, OTHER_CORP]);
    expect((await as(manager).patch(`/api/doctrines/${doc}`).send({ name: 'Mine now' })).status).toBe(404);
    expect((await as(manager).delete(`/api/doctrines/${doc}`)).status).toBe(404);
  });

  it('refuses every write from a non-manager member, and hides fits from outsiders', async () => {
    const doc = await makeDoctrine();
    const fit = await makeFit(doc);
    expect((await as(member).patch(`/api/doctrines/${doc}`).send({ name: 'x' })).status).toBe(403);
    expect((await as(member).delete(`/api/doctrines/${doc}`)).status).toBe(403);
    expect((await as(member).post(`/api/doctrines/${doc}/fits`).send({ eft: RIFTER })).status).toBe(403);
    expect((await as(member).put(`/api/doctrines/fits/${fit}`).send({ name: 'x' })).status).toBe(403);
    expect((await as(member).delete(`/api/doctrines/fits/${fit}`)).status).toBe(403);
    expect((await as(member).put(`/api/doctrines/fits/${fit}/skills`).send({ skills: [{ skillId: 3300, min: 5 }] })).status).toBe(403);
    expect((await as(member).get(`/api/doctrines/fits/${fit}`)).status).toBe(200);
    expect((await as(outsider).get(`/api/doctrines/fits/${fit}`)).status).toBe(404);
    expect((await as(outsider).put(`/api/doctrines/fits/${fit}`).send({ name: 'x' })).status).toBe(404);
  });

  it('stores a fit with computed minimum skills', async () => {
    const doc = await makeDoctrine();
    const res = await as(manager).post(`/api/doctrines/${doc}/fits`).send({ eft: RIFTER });
    expect(res.body).toMatchObject({ doctrineId: doc, name: 'Fleet Rifter', ship: { typeId: 587, name: 'Rifter' } });
    // By skill group (from the SDE), then name.
    expect(res.body.skills.map((s: { group: string; name: string; required: number; min: number }) => [s.group, s.name, s.required, s.min])).toEqual([
      ['Drones', 'Drones', 1, 1], ['Gunnery', 'Gunnery', 1, 1], ['Gunnery', 'Small Projectile Turret', 2, 2],
      ['Spaceship Command', 'Minmatar Frigate', 1, 1], ['Spaceship Command', 'Spaceship Command', 1, 1],
    ]);
  });

  it('refuses unknown lines unless confirmed, and bad EFT', async () => {
    const doc = await makeDoctrine();
    const eft = `${RIFTER}\nMystery Module`;
    const res = await as(manager).post(`/api/doctrines/${doc}/fits`).send({ eft });
    expect(res.status).toBe(422);
    expect(res.body.unknown).toEqual([{ lineNo: 7, text: 'Mystery Module', reason: 'unknown_item' }]);
    expect((await as(manager).post(`/api/doctrines/${doc}/fits`).send({ eft, acceptUnknown: true })).status).toBe(201);
    expect((await as(manager).post(`/api/doctrines/${doc}/fits`).send({ eft: 'nope' })).body.error).toBe('no_header');
    expect((await as(manager).post(`/api/doctrines/${doc}/fits`).send({ eft: '[Hail S, x]' })).body.error).toBe('not_a_ship');
  });

  it('keeps optional items apart: listed, confirmed when unknown, and their skills never count', async () => {
    const doc = await makeDoctrine();
    const opt = 'Warrior II x3\n200mm AutoCannon II, Hail S\nMystery Module';
    const res = await as(manager).post(`/api/doctrines/${doc}/fits`).send({ eft: RIFTER_NO_DRONES, optional: opt });
    expect(res.status).toBe(422);
    expect(res.body.optionalUnknown).toEqual([{ lineNo: 3, text: 'Mystery Module', reason: 'unknown_item' }]);
    const ok = await as(manager).post(`/api/doctrines/${doc}/fits`).send({ eft: RIFTER_NO_DRONES, optional: opt, acceptUnknown: true });
    expect(ok.status).toBe(201);
    expect(ok.body.optional.eft).toBe(opt);
    expect(ok.body.optional.items.map((i: { name: string; qty: number }) => [i.name, i.qty]))
      .toEqual([['Warrior II', 3], ['200mm AutoCannon II', 1], ['Hail S', 1]]);
    // Drones (3436) is needed only by the optional Warrior II: not a fit skill.
    expect(ok.body.skills.map((s: { name: string }) => s.name)).not.toContain('Drones');
    // Members read them; managers change or clear them, which is recorded.
    expect((await as(member).get(`/api/doctrines/fits/${ok.body.id}`)).body.optional.items).toHaveLength(3);
    expect((await as(member).put(`/api/doctrines/fits/${ok.body.id}`).send({ optional: '' })).status).toBe(403);
    const cleared = await as(manager).put(`/api/doctrines/fits/${ok.body.id}`).send({ optional: '' });
    expect(cleared.body.optional).toEqual({ eft: '', items: [] });
    const { rows } = await db.query(`SELECT detail FROM doctrine_history WHERE fit_id = $1 AND action = 'fit.update'`, [ok.body.id]);
    expect(rows[0].detail.optionalChanged).toBe(true);
    expect((await as(manager).put(`/api/doctrines/fits/${ok.body.id}`).send({ optional: 5 })).status).toBe(400);
    expect((await as(manager).put(`/api/doctrines/fits/${ok.body.id}`).send({ optional: 'x\n'.repeat(3000) })).status).toBe(413);
  });

  it('lists fit summaries on the doctrine, and gives the fit page its doctrine', async () => {
    const doc = await makeDoctrine();
    const fit = await makeFit(doc);
    const d = (await as(member).get(`/api/doctrines/${doc}`)).body;
    expect(d.fits).toEqual([{ id: fit, name: 'Fleet Rifter', role: null, ship: { typeId: 587, name: 'Rifter' }, updatedAt: expect.any(String) }]);
    expect((await as(member).get(`/api/doctrines/fits/${fit}`)).body.doctrine).toEqual({ name: 'Rifters', canManage: false, roleSuggestions: [] });
    expect((await as(manager).get(`/api/doctrines/fits/${fit}`)).body.doctrine).toMatchObject({ name: 'Rifters', canManage: true });
  });

  it('edits levels within the rules', async () => {
    const doc = await makeDoctrine();
    const fit = await makeFit(doc);
    const put = (skills: unknown) => as(manager).put(`/api/doctrines/fits/${fit}/skills`).send({ skills });

    expect((await put([{ skillId: 3301, min: 1 }])).body).toMatchObject({ error: 'below_required', required: 2 });
    expect((await put([{ skillId: 3301, min: 3, recommended: 2 }])).body.error).toBe('recommended_below_min');
    expect((await put([{ skillId: 587, min: 1 }])).body.error).toBe('unknown_skill'); // a ship, not a skill
    expect((await put([{ skillId: 3301, min: 6 }])).status).toBe(400);
    expect((await put([])).status).toBe(400);

    const ok = await put([{ skillId: 3301, min: 4, recommended: 5 }, { skillId: 3411, min: 0, recommended: 3 }]);
    expect(ok.status).toBe(200);
    const by = Object.fromEntries(ok.body.skills.map((s: { name: string }) => [s.name, s]));
    expect(by['Small Projectile Turret']).toMatchObject({ required: 2, min: 4, recommended: 5 });
    expect(by.Cybernetics).toMatchObject({ required: 0, min: 0, recommended: 3 });

    // A recommended level equal to the minimum (V and V) is stored as none.
    const five = await put([{ skillId: 3301, min: 5, recommended: 5 }]);
    expect(five.body.skills.find((s: { name: string }) => s.name === 'Small Projectile Turret')).toMatchObject({ min: 5, recommended: null });

    // Removing the hand-added skill.
    const removed = await put([{ skillId: 3411, min: 0, recommended: null }]);
    expect(removed.body.skills.some((s: { name: string }) => s.name === 'Cybernetics')).toBe(false);
  });

  it('starts fits at v1 and adds one for every change, not for an unchanged save', async () => {
    const doc = await makeDoctrine();
    const fit = await makeFit(doc);
    const version = async () => (await as(manager).get(`/api/doctrines/fits/${fit}`)).body.version;
    expect(await version()).toBe(1);
    await as(manager).put(`/api/doctrines/fits/${fit}`).send({ name: 'Renamed' });
    expect(await version()).toBe(2);
    await as(manager).put(`/api/doctrines/fits/${fit}`).send({ name: 'Renamed' });
    expect(await version()).toBe(2);
    await as(manager).put(`/api/doctrines/fits/${fit}/skills`).send({ skills: [{ skillId: 3301, min: 4 }] });
    expect(await version()).toBe(3);
    await as(manager).put(`/api/doctrines/fits/${fit}`).send({ role: 'DPS', optional: 'Hail S x100' });
    expect(await version()).toBe(4);
  });

  it('re-computes on a new EFT and keeps the manager\'s levels', async () => {
    const doc = await makeDoctrine();
    const fit = await makeFit(doc);
    await as(manager).put(`/api/doctrines/fits/${fit}/skills`).send({ skills: [
      { skillId: 3301, min: 4 }, { skillId: 3411, min: 2 }, { skillId: 3300, min: 1, recommended: 5 },
    ] });
    const res = await as(manager).put(`/api/doctrines/fits/${fit}`).send({ eft: RIFTER_NO_DRONES, name: 'No drones' });
    expect(res.status).toBe(200);
    expect(res.body.name).toBe('No drones');
    const by = Object.fromEntries(res.body.skills.map((s: { name: string }) => [s.name, s]));
    expect(by.Drones).toBeUndefined();
    expect(by['Small Projectile Turret']).toMatchObject({ required: 2, min: 4 });
    expect(by.Cybernetics).toMatchObject({ required: 0, min: 2 });
    expect(by.Gunnery).toMatchObject({ required: 1, min: 1, recommended: 5 });
  });

  it('deletes fits and doctrines (fits cascade)', async () => {
    const doc = await makeDoctrine();
    const fit = await makeFit(doc);
    expect((await as(manager).delete(`/api/doctrines/fits/${fit}`)).status).toBe(200);
    await makeFit(doc);
    expect((await as(manager).delete(`/api/doctrines/${doc}`)).status).toBe(200);
    const { rows } = await db.query(`SELECT (SELECT count(*) FROM fits)::int AS f, (SELECT count(*) FROM fit_skill_levels)::int AS l`);
    expect(rows[0]).toEqual({ f: 0, l: 0 });
  });

  it('rejects non-numeric and out-of-range ids', async () => {
    expect((await as(manager).get('/api/doctrines/abc')).status).toBe(404);
    expect((await as(manager).get('/api/doctrines/99999999999')).status).toBe(404);
    expect((await as(manager).get('/api/doctrines/fits/0')).status).toBe(404);
  });
});

describe.skipIf(!dbReady)('recomputeAllFits (integration)', () => {
  it('applies a changed SDE requirement to stored fits, keeping manager levels', async () => {
    await truncateAll();
    await seedMiniSde();
    const mgr = await seedUser({ characterId: 2001, corpId: CORP });
    await db.query(`INSERT INTO org_managers VALUES ('corp', $1, 2001)`, [CORP]);
    sessionUserId = mgr;
    const app = makeApp();
    const doc = (await request(app).post('/api/doctrines').send({ orgKind: 'corp', orgId: CORP, name: 'R' })).body.id;
    const fit = (await request(app).post(`/api/doctrines/${doc}/fits`).send({ eft: RIFTER })).body.id;
    await request(app).put(`/api/doctrines/fits/${fit}/skills`).send({ skills: [{ skillId: 3327, min: 3 }] });

    // CCP raises the gun's turret requirement to 4.
    await db.query(`UPDATE sde_type_skills SET level = 4 WHERE type_id = 2873 AND skill_id = 3301`);
    const { recomputeAllFits } = await import('../services/doctrines.js');
    expect(await recomputeAllFits()).toBe(1);
    expect(await recomputeAllFits()).toBe(0);
    const by = Object.fromEntries((await request(app).get(`/api/doctrines/fits/${fit}`)).body.skills
      .map((s: { name: string; required: number; min: number }) => [s.name, [s.required, s.min]]));
    expect(by['Small Projectile Turret']).toEqual([4, 4]);
    expect(by['Spaceship Command']).toEqual([1, 3]);
  });
});

describe.skipIf(!dbReady)('doctrine history (integration)', () => {
  beforeEach(() => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async () => new Response('[]', { status: 200 }));
  });
  afterEach(() => { vi.restoreAllMocks(); });

  it('records who changed what, and shows it to managers only', async () => {
    await truncateAll();
    await seedMiniSde();
    const mgr = await seedUser({ characterId: 4001, corpId: CORP, name: 'Boss' });
    const member = await seedUser({ characterId: 4002, corpId: CORP });
    await db.query(`INSERT INTO org_managers VALUES ('corp', $1, 4001)`, [CORP]);
    const app = makeApp();
    sessionUserId = mgr;
    const doc = (await request(app).post('/api/doctrines').send({ orgKind: 'corp', orgId: CORP, name: 'R' })).body.id;
    const fit = (await request(app).post(`/api/doctrines/${doc}/fits`).send({ eft: RIFTER })).body.id;
    await request(app).put(`/api/doctrines/fits/${fit}/skills`).send({ skills: [{ skillId: 3301, min: 3, recommended: 4 }] });
    // A no-op edit leaves no entry.
    await request(app).put(`/api/doctrines/fits/${fit}/skills`).send({ skills: [{ skillId: 3301, min: 3, recommended: 4 }] });
    await request(app).put(`/api/doctrines/fits/${fit}`).send({ name: 'Renamed' });
    await request(app).patch(`/api/doctrines/${doc}`).send({ name: 'R2' });

    const h = await request(app).get(`/api/doctrines/${doc}/history`);
    expect(h.status).toBe(200);
    expect(h.body.entries.map((e: { action: string }) => e.action)).toEqual(
      ['doctrine.update', 'fit.update', 'fit.levels', 'fit.create', 'doctrine.create']);
    const levels = h.body.entries[2];
    expect(levels).toMatchObject({ characterName: 'Boss', fitId: fit,
      detail: { changes: [{ skillId: 3301, before: { min: 2, recommended: null }, after: { min: 3, recommended: 4 } }] } });
    expect(h.body.skillNames).toEqual({ 3301: 'Small Projectile Turret' });
    expect(h.body.entries[1].detail).toMatchObject({ nameBefore: 'Fleet Rifter', name: 'Renamed' });

    sessionUserId = member;
    expect((await request(app).get(`/api/doctrines/${doc}/history`)).status).toBe(403);

    sessionUserId = mgr;
    await request(app).delete(`/api/doctrines/fits/${fit}`);
    await request(app).delete(`/api/doctrines/${doc}`);
    const { rows } = await db.query(`SELECT action FROM doctrine_history WHERE doctrine_id = $1 ORDER BY id DESC LIMIT 2`, [doc]);
    expect(rows.map((r) => r.action)).toEqual(['doctrine.delete', 'fit.delete']);
  });
});

describe.skipIf(!dbReady)('affiliation re-check (integration)', () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it('moves a pilot who changed corp once the stored value is stale', async () => {
    await truncateAll();
    const pilotId = await seedUser({ characterId: 5001, corpId: CORP });
    const doc = await db.query<{ id: number }>(
      `INSERT INTO doctrines (org_kind, org_id, name) VALUES ('corp', $1, 'Old corp doctrine') RETURNING id`, [CORP]);
    const asked: string[] = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (url, init) => {
      asked.push(String(url));
      if (String(url).endsWith('/characters/affiliation/')) {
        expect(JSON.parse(String(init?.body))).toEqual([5001]);
        return new Response(JSON.stringify([{ character_id: 5001, corporation_id: OTHER_CORP }]), { status: 200 });
      }
      return new Response('[]', { status: 200 });
    });
    const app = makeApp();
    sessionUserId = pilotId;

    // Fresh: no ESI call, still sees the old corp's doctrine.
    expect((await request(app).get(`/api/doctrines/${doc.rows[0].id}`)).status).toBe(200);
    expect(asked.filter((u) => u.includes('affiliation'))).toHaveLength(0);

    // Stale: re-checked, now in another corp, the doctrine is gone.
    await db.query(`UPDATE users SET affiliation_checked_at = NOW() - interval '1 hour' WHERE id = $1`, [pilotId]);
    expect((await request(app).get(`/api/doctrines/${doc.rows[0].id}`)).status).toBe(404);
    const { rows } = await db.query(`SELECT corp_id::float8 AS c, alliance_id FROM users WHERE id = $1`, [pilotId]);
    expect(rows[0]).toEqual({ c: OTHER_CORP, alliance_id: null });
  });

  it('keeps the stored corp when ESI fails', async () => {
    await truncateAll();
    const pilotId = await seedUser({ characterId: 5002, corpId: CORP });
    await db.query(`UPDATE users SET affiliation_checked_at = NULL WHERE id = $1`, [pilotId]);
    vi.spyOn(globalThis, 'fetch').mockImplementation(async () => new Response('{}', { status: 502 }));
    sessionUserId = pilotId;
    const res = await request(makeApp()).get('/api/doctrines');
    expect(res.status).toBe(200);
    expect(res.body.orgs[0]).toMatchObject({ kind: 'corp', id: CORP });
  });
});

describe.skipIf(!dbReady)('fit roles (integration)', () => {
  beforeEach(() => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async () => new Response('[]', { status: 200 }));
  });
  afterEach(() => { vi.restoreAllMocks(); });

  it('sets, groups, suggests, clears and records roles', async () => {
    await truncateAll();
    await seedMiniSde();
    const mgr = await seedUser({ characterId: 8001, corpId: CORP });
    const member = await seedUser({ characterId: 8002, corpId: CORP });
    await db.query(`INSERT INTO org_managers VALUES ('corp', $1, 8001)`, [CORP]);
    const app = makeApp();
    sessionUserId = mgr;
    const a = (await request(app).post('/api/doctrines').send({ orgKind: 'corp', orgId: CORP, name: 'NANI' })).body.id;
    const b = (await request(app).post('/api/doctrines').send({ orgKind: 'corp', orgId: CORP, name: 'Other' })).body.id;
    const dps = await request(app).post(`/api/doctrines/${a}/fits`).send({ eft: RIFTER, name: 'Z DPS', role: '  DPS ' });
    expect(dps.status).toBe(201);
    expect(dps.body.role).toBe('DPS');
    await request(app).post(`/api/doctrines/${a}/fits`).send({ eft: RIFTER, name: 'A Logi', role: 'Logi' });
    await request(app).post(`/api/doctrines/${a}/fits`).send({ eft: RIFTER, name: 'No role' });
    await request(app).post(`/api/doctrines/${b}/fits`).send({ eft: RIFTER, name: 'Elsewhere', role: 'E-War' });

    // Grouped by role (A-Z), fits without a role last.
    const d = await request(app).get(`/api/doctrines/${a}`);
    expect(d.body.fits.map((f: { name: string; role: string | null }) => [f.role, f.name])).toEqual(
      [['DPS', 'Z DPS'], ['Logi', 'A Logi'], [null, 'No role']]);
    expect(d.body.roleSuggestions).toEqual(['DPS', 'E-War', 'Logi']);
    const list = await request(app).get('/api/doctrines');
    expect(list.body.doctrines.find((x: { id: number }) => x.id === a).fits.map((f: { role: string | null }) => f.role)).toEqual(['DPS', 'Logi', null]);

    // Change, then clear; both in the history.
    const fitId = dps.body.id;
    expect((await request(app).put(`/api/doctrines/fits/${fitId}`).send({ role: 'Anchor' })).body.role).toBe('Anchor');
    expect((await request(app).put(`/api/doctrines/fits/${fitId}`).send({ role: '' })).body.role).toBeNull();
    const h = await request(app).get(`/api/doctrines/${a}/history`);
    expect(h.body.entries.slice(0, 2).map((e: { detail: object }) => e.detail)).toEqual([
      expect.objectContaining({ roleBefore: 'Anchor', role: null }),
      expect.objectContaining({ roleBefore: 'DPS', role: 'Anchor' }),
    ]);

    // Bad input, and members can't set roles or see suggestions.
    expect((await request(app).put(`/api/doctrines/fits/${fitId}`).send({ role: 'x'.repeat(51) })).status).toBe(400);
    expect((await request(app).put(`/api/doctrines/fits/${fitId}`).send({ role: 5 })).status).toBe(400);
    sessionUserId = member;
    expect((await request(app).put(`/api/doctrines/fits/${fitId}`).send({ role: 'DPS' })).status).toBe(403);
    expect((await request(app).get(`/api/doctrines/${a}`)).body.roleSuggestions).toEqual([]);
  });
});

describe.skipIf(!dbReady)('doctrine groups (integration)', () => {
  beforeEach(() => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async () => new Response('[]', { status: 200 }));
  });
  afterEach(() => { vi.restoreAllMocks(); });

  it('are optional, ordered first in the list, suggested, cleared and recorded', async () => {
    await truncateAll();
    const mgr = await seedUser({ characterId: 9001, corpId: CORP });
    const member = await seedUser({ characterId: 9002, corpId: CORP });
    await db.query(`INSERT INTO org_managers VALUES ('corp', $1, 9001)`, [CORP]);
    const app = makeApp();
    sessionUserId = mgr;
    const mk = (name: string, category?: unknown) =>
      request(app).post('/api/doctrines').send({ orgKind: 'corp', orgId: CORP, name, ...(category === undefined ? {} : { category }) });
    const nani = (await mk('NANI', ' Shield ')).body.id;
    await mk('Ferox', 'Shield');
    await mk('Eagles', 'Armor');
    await mk('Loose');
    expect((await mk('Bad', 'x'.repeat(51))).status).toBe(400);

    const list = await request(app).get('/api/doctrines');
    expect(list.body.doctrines.map((d: { category: string | null; name: string }) => [d.category, d.name])).toEqual(
      [['Armor', 'Eagles'], ['Shield', 'Ferox'], ['Shield', 'NANI'], [null, 'Loose']]);
    const d = await request(app).get(`/api/doctrines/${nani}`);
    expect(d.body).toMatchObject({ category: 'Shield', categorySuggestions: ['Armor', 'Shield'] });

    // Editing other fields keeps the group; '' clears it.
    await request(app).patch(`/api/doctrines/${nani}`).send({ description: 'x' });
    expect((await request(app).get(`/api/doctrines/${nani}`)).body.category).toBe('Shield');
    await request(app).patch(`/api/doctrines/${nani}`).send({ category: '' });
    expect((await request(app).get(`/api/doctrines/${nani}`)).body.category).toBeNull();
    const h = await request(app).get(`/api/doctrines/${nani}/history`);
    expect(h.body.entries[0].detail).toMatchObject({ categoryBefore: 'Shield', category: null });

    sessionUserId = member;
    expect((await request(app).patch(`/api/doctrines/${nani}`).send({ category: 'Armor' })).status).toBe(403);
    expect((await request(app).get(`/api/doctrines/${nani}`)).body.categorySuggestions).toEqual([]);
  });
});

describe.skipIf(!dbReady)('fit slot layout (integration)', () => {
  beforeEach(() => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async () => new Response('[]', { status: 200 }));
  });
  afterEach(() => { vi.restoreAllMocks(); });

  it('places fitted modules by slot, ignoring spares in cargo', async () => {
    await truncateAll();
    await seedMiniSde();
    const mgr = await seedUser({ characterId: 9101, corpId: CORP });
    await db.query(`INSERT INTO org_managers VALUES ('corp', $1, 9101)`, [CORP]);
    const app = makeApp();
    sessionUserId = mgr;
    const doc = (await request(app).post('/api/doctrines').send({ orgKind: 'corp', orgId: CORP, name: 'L' })).body.id;
    const eft = '[Rifter, L]\nDamage Control II\n\n\n200mm AutoCannon II, Hail S\n200mm AutoCannon II, Hail S\n\n\nWarrior II x2\n\n\nDamage Control II x1\nHail S x100';
    const fit = await request(app).post(`/api/doctrines/${doc}/fits`).send({ eft });
    expect(fit.status).toBe(201);
    const mod = (typeId: number, name: string, key: string) => ({ typeId, name, key, canActivate: false, canOverheat: false, offline: false });
    expect(fit.body.layout).toEqual({
      slots: { high: 3, mid: 3, low: 4, rig: 3, subsystem: 0 },
      // key = EFT line and copy, so module states survive identical modules.
      modules: { high: [mod(2873, '200mm AutoCannon II', '5.0'), mod(2873, '200mm AutoCannon II', '6.0')], mid: [],
        low: [mod(2046, 'Damage Control II', '2.0')], rig: [], subsystem: [] },
    });
    expect(fit.body.items.find((i: { name: string }) => i.name === 'Damage Control II')).toMatchObject({ qty: 2, fitted: 1 });
  });

  it('keeps the pasted order within a rack, with empty slots where they were listed', async () => {
    await truncateAll();
    await seedMiniSde();
    await db.query(`INSERT INTO sde_types (id, group_id, name, published) VALUES (5001, 60, 'Mid A', true), (5002, 60, 'Mid B', true)`);
    await db.query(`INSERT INTO sde_type_slots VALUES (5001, 'mid'), (5002, 'mid')`);
    const mgr = await seedUser({ characterId: 9102, corpId: CORP });
    await db.query(`INSERT INTO org_managers VALUES ('corp', $1, 9102)`, [CORP]);
    const app = makeApp();
    sessionUserId = mgr;
    const doc = (await request(app).post('/api/doctrines').send({ orgKind: 'corp', orgId: CORP, name: 'O' })).body.id;
    const eft = '[Rifter, O]\n\nMid A\n[Empty Med slot]\nMid B\nMid A\n\n[Empty High slot]\n200mm AutoCannon II';
    const fit = await request(app).post(`/api/doctrines/${doc}/fits`).send({ eft });
    const names = (list: ({ name: string } | null)[]) => list.map((m) => m?.name ?? null);
    expect(names(fit.body.layout.modules.mid)).toEqual(['Mid A', null, 'Mid B', 'Mid A']);
    expect(names(fit.body.layout.modules.high)).toEqual([null, '200mm AutoCannon II']);
    expect(fit.body.layout.slots).toMatchObject({ high: 3, mid: 4 });
  });
});
