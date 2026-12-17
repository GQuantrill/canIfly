import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import express from 'express';
import request from 'supertest';
import { ensureIntegrationDb, truncateAll, seedUser, seedMiniSde } from '../test/integrationDb.js';
import { db } from '../db.js';
import { doctrinesRouter } from './doctrines.js';
import { encryptToken } from '../utils/tokenCrypto.js';
import { clearPilotSkillsCache } from '../services/pilotSkills.js';
import { resetEsiBackoff } from '../utils/esi.js';
import { SCOPE } from '../utils/scopes.js';
import { clearDogmaCache } from '../services/fits/stats.js';
import { config } from '../config.js';

const dbReady = await ensureIntegrationDb();

let sessionUserId = 0;
function makeApp() {
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    (req as unknown as { session: Record<string, unknown> }).session = { userId: sessionUserId };
    next();
  });
  app.use('/api/doctrines', doctrinesRouter);
  return app;
}

const CORP = 98000001;
const RIFTER = `[Rifter, Fleet Rifter]\nDamage Control II\n\n200mm AutoCannon II, Hail S`;

// A fake ESI. Records which URLs were asked for, so tests can check the
// character id and caching.
type EsiReply = { status?: number; body?: unknown; headers?: Record<string, string> };
let esi: Record<string, EsiReply>;
let calls: string[];
function mockEsi() {
  calls = [];
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input: string | URL | Request) => {
    const url = String(input);
    calls.push(url);
    const key = Object.keys(esi).find((k) => url.endsWith(k));
    const r = key ? esi[key] : { status: 404, body: { error: 'not found' } };
    return new Response(JSON.stringify(r.body ?? {}), {
      status: r.status ?? 200,
      headers: { 'content-type': 'application/json', 'x-esi-error-limit-remain': '100', 'x-esi-error-limit-reset': '30', ...r.headers },
    });
  });
}

async function giveToken(userId: number, scopes: string[]) {
  await db.query(
    `UPDATE users SET access_token = $2, refresh_token = $3, token_expires_at = NOW() + interval '15 minutes', esi_scopes = $4 WHERE id = $1`,
    [userId, encryptToken('access'), encryptToken('refresh'), scopes]);
}

describe.skipIf(!dbReady)('pilot skill checks (integration)', () => {
  let app: express.Express;
  let mgr: number, pilot: number, fitId: number;

  beforeEach(async () => {
    await truncateAll();
    clearPilotSkillsCache();
    resetEsiBackoff();
    await seedMiniSde();
    mgr = await seedUser({ characterId: 3001, corpId: CORP });
    pilot = await seedUser({ characterId: 3002, corpId: CORP });
    await db.query(`INSERT INTO org_managers VALUES ('corp', $1, 3001)`, [CORP]);
    app = makeApp();
    sessionUserId = mgr;
    const doc = (await request(app).post('/api/doctrines').send({ orgKind: 'corp', orgId: CORP, name: 'R' })).body.id;
    fitId = (await request(app).post(`/api/doctrines/${doc}/fits`).send({ eft: RIFTER })).body.id;
    // Recommend Small Projectile Turret 4 (required 2).
    await request(app).put(`/api/doctrines/fits/${fitId}/skills`).send({ skills: [{ skillId: 3301, min: 2, recommended: 4 }] });
    await giveToken(pilot, [SCOPE.skills, SCOPE.skillQueue]);
    esi = {
      '/characters/3002/skills/': { body: { total_sp: 1, skills: [
        { skill_id: 3329, active_skill_level: 1, trained_skill_level: 1, skillpoints_in_skill: 500 },
        { skill_id: 3327, active_skill_level: 1, trained_skill_level: 1, skillpoints_in_skill: 250 },
        { skill_id: 3300, active_skill_level: 1, trained_skill_level: 1, skillpoints_in_skill: 250 },
        { skill_id: 3301, active_skill_level: 2, trained_skill_level: 2, skillpoints_in_skill: 1415 },
      ] } },
      '/characters/3002/attributes/': { body: { charisma: 17, intelligence: 20, memory: 20, perception: 27, willpower: 21 } },
      '/characters/3002/skillqueue/': { body: [{ skill_id: 3301, finished_level: 4, queue_position: 0, finish_date: '2027-01-05T00:00:00Z' }] },
    };
    mockEsi();
  });
  afterEach(() => { vi.restoreAllMocks(); });

  async function seedDogma() {
    await db.query(`INSERT INTO sde_categories VALUES (1,'Owner',true)`);
    await db.query(`INSERT INTO sde_groups VALUES (1,1,'Character',true)`);
    await db.query(`INSERT INTO sde_types (id, group_id, name, published) VALUES (1373,1,'Character',false)`);
    await db.query(`INSERT INTO sde_type_skills VALUES (2046,3300,3)`);
    await db.query(`INSERT INTO sde_dogma_attributes VALUES
      (50,'cpu',0,true,false),(48,'cpuOutput',0,true,true),(30,'power',0,true,false),(11,'powerOutput',0,true,true),
      (51,'speed',0,false,false),(64,'damageMultiplier',1,false,true),(116,'explosiveDamage',0,true,true),
      (117,'kineticDamage',0,true,true),(280,'skillLevel',0,true,true),(441,'turretSpeeBonus',0,true,true)`);
    const mods = (m: object[]) => JSON.stringify(m);
    await db.query(`INSERT INTO sde_dogma_effects VALUES
      (10,'targetAttack',2,51,6,'[]'),(42,'turretFitted',0,null,null,'[]'),(16,'online',1,null,null,'[]'),
      (9001,'gunnerySelf',0,null,null,$1),(9002,'gunneryRof',0,null,null,$2)`, [
      mods([{ func: 'ItemModifier', domain: 'itemID', modifiedAttributeID: 441, modifyingAttributeID: 280, operation: 0 }]),
      mods([{ func: 'LocationRequiredSkillModifier', domain: 'shipID', modifiedAttributeID: 51, modifyingAttributeID: 441, operation: 6, skillTypeID: 3300 }]),
    ]);
    await db.query(`INSERT INTO sde_type_dogma VALUES
      (1373,'{}','{}'),
      (587,'{"48":130,"11":41}','{}'),
      (2873,'{"50":10,"30":5,"51":3000,"64":2,"182":3301,"183":3300,"54":1200,"158":5000,"38":1,"1795":10000,"2733":0.1,"2734":0.5}','{42,10}'),
      (12608,'{"117":10,"116":5,"161":0.0125}','{}'),
      (2046,'{"50":25,"30":1}','{16}'),
      (3300,'{"441":-2}','{9001,9002}')`);
    clearDogmaCache();
  }

  it('checks every character on the account; an alt that cannot be read is reported, not fatal', async () => {
    await seedUser({ characterId: 3009, name: 'Alt', corpId: CORP, altOf: pilot });
    sessionUserId = pilot;
    const r = await request(app).get('/api/doctrines/check');
    expect(r.status).toBe(200);
    expect(r.body.characters.map((c: { characterId: number; active: boolean; error: string | null }) => [c.characterId, c.active, c.error]))
      .toEqual([[3002, true, null], [3009, false, 'relogin_needed']]);
    expect(r.body.characters[0].fits[fitId]).toEqual(r.body.fits[fitId]);
    expect(r.body.characters[1].fits).toEqual({});
    // Narrowed to one fit (the fit page) or one doctrine; other fits aren't checked.
    sessionUserId = mgr;
    const second = (await request(app).post(`/api/doctrines/${(await db.query(`SELECT doctrine_id FROM fits WHERE id = $1`, [fitId])).rows[0].doctrine_id}/fits`)
      .send({ eft: RIFTER, name: 'Second' })).body.id;
    sessionUserId = pilot;
    const one = await request(app).get(`/api/doctrines/check?fit=${fitId}`);
    expect(Object.keys(one.body.fits)).toEqual([String(fitId)]);
    expect(Object.keys(one.body.characters[0].fits)).toEqual([String(fitId)]);
    const all = await request(app).get('/api/doctrines/check');
    expect(Object.keys(all.body.fits).sort()).toEqual([String(fitId), String(second)].sort());
    expect((await request(app).get('/api/doctrines/check?doctrine=999999')).body.fits).toEqual({});
    // The alt never reached ESI.
    expect(calls.some((u) => u.includes('/3009/'))).toBe(false);
  });

  it('still gives an alt\'s badges when the active character\'s token is dead', async () => {
    const alt = await seedUser({ characterId: 3010, name: 'Alt', corpId: CORP, altOf: pilot });
    await giveToken(alt, [SCOPE.skills]);
    esi['/characters/3010/skills/'] = esi['/characters/3002/skills/'];
    esi['/characters/3010/attributes/'] = esi['/characters/3002/attributes/'];
    sessionUserId = pilot;
    await db.query(`UPDATE users SET refresh_token = NULL WHERE id = $1`, [pilot]);
    const r = await request(app).get('/api/doctrines/check');
    expect(r.status).toBe(200);
    expect(r.body.error).toBe('relogin_needed');
    expect(r.body.characters.map((c: { characterId: number; error: string | null }) => [c.characterId, c.error]))
      .toEqual([[3002, 'relogin_needed'], [3010, null]]);
    expect(r.body.characters[1].fits[fitId].status).toBe('min_only');
  });

  it('flags optional items the pilot cannot use', async () => {
    await seedDogma();
    await db.query(`UPDATE fits SET optional_eft = 'Warrior II x1' WHERE id = $1`, [fitId]);
    sessionUserId = pilot;
    const r = await request(app).get(`/api/doctrines/fits/${fitId}/stats`);
    expect(r.body.missing[2488]).toEqual([{ skillId: 3436, name: 'Drones', level: 1, have: 0 }]);
  });

  it('gives fitting stats with the pilot\'s skills, or all at V, and flags what they cannot use', async () => {
    await seedDogma();
    sessionUserId = pilot;
    const r = await request(app).get(`/api/doctrines/fits/${fitId}/stats`);
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ skills: 'pilot', pilotAvailable: true });
    expect(r.body.stats.fitting.cpu).toEqual({ used: 35, total: 130 });
    expect(r.body.stats.offense.weaponVolley).toBeCloseTo(30);
    expect(r.body.stats.offense.weaponDps).toBeCloseTo(30 / 2.94); // Gunnery I: 2% faster
    expect(r.body.missing).toEqual({ 2046: [{ skillId: 3300, name: 'Gunnery', level: 3, have: 1 }] });
    // 80 shots a clip, then a 10 s reload.
    expect(r.body.stats.offense.weaponDpsSustained).toBeCloseTo(30 * 80 / ((80 * 2940 + 10000) / 1000));
    // Spool-up: +10% a cycle up to +50%, so five cycles.
    expect(r.body.stats.offense.weaponDpsSpooled).toBeCloseTo(1.5 * 30 / 2.94);
    expect(r.body.stats.offense.spoolSeconds).toBeCloseTo(5 * 2.94);
    expect(r.body.stats.targets).toEqual([
      { typeId: 2873, name: '200mm AutoCannon II', count: 1, kind: 'turret', value: null, valueSpooled: null, range: 1200, falloff: 5000 }]);

    const all5 = await request(app).get(`/api/doctrines/fits/${fitId}/stats?skills=all5`);
    expect(all5.body.skills).toBe('all5');
    expect(all5.body.stats.offense.weaponDps).toBeCloseTo(30 / 2.7);
    expect(all5.body.missing).toEqual(r.body.missing); // always the pilot's own gaps
  });

  it('takes module states: offline frees CPU, online stops firing', async () => {
    await seedDogma();
    sessionUserId = pilot;
    // The layout says which modules can be switched on: the gun, not the damage control.
    const layout = (await request(app).get(`/api/doctrines/fits/${fitId}`)).body.layout;
    expect(layout.modules.high[0]).toMatchObject({ key: '4.0', canActivate: true });
    expect(layout.modules.low[0]).toMatchObject({ key: '2.0', canActivate: false });
    // RIFTER: line 2 = Damage Control II, line 4 = the autocannon.
    const off = await request(app).get(`/api/doctrines/fits/${fitId}/stats?states=2.0:f,4.0:o`);
    expect(off.body.stats.fitting.cpu.used).toBe(10);
    expect(off.body.stats.offense.weaponDps).toBe(0);
    const junk = await request(app).get(`/api/doctrines/fits/${fitId}/stats?states=x.y:z,2.0:q,,4:f`);
    expect(junk.status).toBe(200);
    expect(junk.body.stats.fitting.cpu.used).toBe(35); // nothing valid: defaults
  });

  it('applies fleet boosts from burst charges', async () => {
    await seedDogma();
    await db.query(`INSERT INTO sde_groups VALUES (1769,8,'Shield Command Burst Charges',true),(1770,7,'Command Burst',true)`);
    await db.query(`INSERT INTO sde_types (id, group_id, name, published, meta_group_id) VALUES
      (42695,1769,'Shield Harmonizing Charge',true,null),(43555,1770,'Shield Command Burst II',true,2)`);
    await db.query(`INSERT INTO sde_dogma_attributes VALUES (271,'shieldEmDamageResonance',1,false,false)`);
    await db.query(`INSERT INTO sde_dogma_effects (id, name, category, duration_attr, discharge_attr, modifiers) VALUES (6737,'chargeBonusWarfareCharge',0,null,null,$1)`, [
      JSON.stringify([
        { func: 'ItemModifier', domain: 'otherID', modifiedAttributeID: 2468, modifyingAttributeID: 2468, operation: 7 },
        { func: 'ItemModifier', domain: 'otherID', modifiedAttributeID: 2469, modifyingAttributeID: 2596, operation: 4 },
      ])]);
    await db.query(`INSERT INTO sde_type_dogma VALUES (42695,'{"2468":10,"2596":-8}','{6737}'),(43555,'{"604":1769,"2469":1.25}','{}')`);
    await db.query(`INSERT INTO sde_dbuffs VALUES (10,'min',6,'{"item":[271],"location":[],"locationGroup":[],"locationSkill":[]}')`);
    clearDogmaCache();
    sessionUserId = pilot;
    const r = await request(app).get(`/api/doctrines/fits/${fitId}/stats?boosts=42695,999`);
    expect(r.body.stats.boosts).toEqual([{ buffId: 10, value: -10 }]); // 1.25 x -8
    expect(r.body.stats.defense.shield.resists[0]).toBeCloseTo(0.1);
    const opts = await request(app).get('/api/doctrines/fits/0/stats'); // not a fit: 404, nothing leaks
    expect(opts.status).toBe(404);
  });

  it('counts fighter squadrons within the hull\'s tubes', async () => {
    await seedDogma();
    await db.query(`INSERT INTO sde_categories VALUES (87,'Fighter',true)`);
    await db.query(`INSERT INTO sde_groups VALUES (1652,87,'Light Fighter',true)`);
    await db.query(`INSERT INTO sde_types (id, group_id, name, published) VALUES (40556,1652,'Templar II',true)`);
    await db.query(`INSERT INTO sde_type_dogma VALUES (40556,'{"2212":1,"2215":6,"2226":1,"2227":108,"2233":5000,"2130":1,"2131":196.5,"2182":14000}','{6465,6431}')`);
    await db.query(`INSERT INTO sde_fighter_charges VALUES (40556, 18, 4)`);
    await db.query(`UPDATE sde_type_dogma SET attrs = attrs || '{"2216":1,"2217":1}' WHERE type_id = 587`);
    clearDogmaCache();
    sessionUserId = mgr;
    const doc = (await request(app).post('/api/doctrines').send({ orgKind: 'corp', orgId: CORP, name: 'F' })).body.id;
    const f = (await request(app).post(`/api/doctrines/${doc}/fits`).send({ eft: `${RIFTER}\n\nTemplar II x6\nTemplar II x6` })).body.id;
    sessionUserId = pilot;
    const r = await request(app).get(`/api/doctrines/fits/${f}/stats`);
    expect(r.body.stats.fighters).toEqual({ tubes: { used: 1, total: 1 }, squadrons: 1 }); // one tube
    const attack = 108 / 5, missiles = 196.5 / 14;
    expect(r.body.stats.offense.fighterDps).toBeCloseTo((attack + missiles) * 6);
    // Each missile charge takes 4 s to rearm after its 14 s cycle.
    expect(r.body.stats.offense.fighterDpsSustained).toBeCloseTo((attack + missiles * 14 / 18) * 6);
  });

  it('falls back to all skills at V when ESI fails, flagging nothing', async () => {
    await seedDogma();
    esi = {};
    sessionUserId = pilot;
    const r = await request(app).get(`/api/doctrines/fits/${fitId}/stats`);
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ skills: 'all5', pilotAvailable: false, missing: {} });
    expect(r.body.stats.offense.weaponDps).toBeCloseTo(30 / 2.7);
  });

  it('hides stats of fits outside the pilot\'s orgs', async () => {
    await seedDogma();
    sessionUserId = await seedUser({ characterId: 3009, corpId: 98000099 });
    const r = await request(app).get(`/api/doctrines/fits/${fitId}/stats`);
    expect(r.status).toBe(404);
  });

  it('gives a badge per visible fit and caches the ESI calls', async () => {
    sessionUserId = pilot;
    const r1 = await request(app).get('/api/doctrines/check');
    expect(r1.status).toBe(200);
    expect(r1.body.fits[fitId]).toMatchObject({ status: 'min_only', minTrainSeconds: 0 });
    expect(r1.body.fits[fitId].recommendedTrainSeconds).toBeGreaterThan(0);
    expect(calls.every((u) => u.includes('/characters/3002/'))).toBe(true);
    expect(calls).toHaveLength(3);
    await request(app).get('/api/doctrines/check');
    expect(calls).toHaveLength(3); // cached
  });

  it('lists named gaps with the queue finish date', async () => {
    sessionUserId = pilot;
    const r = await request(app).get(`/api/doctrines/fits/${fitId}/check`);
    expect(r.status).toBe(200);
    expect(r.body.status).toBe('min_only');
    expect(r.body.missingRecommended).toEqual([expect.objectContaining({
      skillId: 3301, name: 'Small Projectile Turret', group: 'Gunnery', have: 2, need: 4, queuedFinish: '2027-01-05T00:00:00Z',
    })]);
    expect(r.body.hasQueueScope).toBe(true);
  });

  it('fills a skill plan with prerequisites the fit doesn\'t list (a skill added by hand)', async () => {
    // Test data: Drones needs Cybernetics 2, at two levels deep from nothing the fit lists.
    await db.query(`INSERT INTO sde_type_skills VALUES (3436, 3411, 2)`);
    sessionUserId = mgr;
    expect((await request(app).put(`/api/doctrines/fits/${fitId}/skills`).send({ skills: [{ skillId: 3436, min: 1, recommended: null }] })).status).toBe(200);
    sessionUserId = pilot;
    const r = await request(app).get(`/api/doctrines/fits/${fitId}/check`);
    expect(r.body.missingMin.map((g: { name: string }) => g.name)).toEqual(['Drones']); // the gap list stays the fit's own
    expect(r.body.planMin.map((p: { name: string; level: number }) => `${p.name} ${p.level}`)).toEqual(['Cybernetics 1', 'Cybernetics 2', 'Drones 1']);
  });

  it('is missing when a minimum is not met, and skips the queue without its scope', async () => {
    await giveToken(pilot, [SCOPE.skills]);
    esi['/characters/3002/skills/'] = { body: { skills: [] } };
    sessionUserId = pilot;
    const r = await request(app).get(`/api/doctrines/fits/${fitId}/check`);
    expect(r.body.status).toBe('missing');
    expect(r.body.missingMin.map((g: { name: string }) => g.name).sort()).toEqual(
      ['Gunnery', 'Minmatar Frigate', 'Small Projectile Turret', 'Spaceship Command']);
    // The skill plan: a line per level, each skill after its prerequisites.
    const lines: string[] = r.body.planMin.map((p: { name: string; level: number }) => `${p.name} ${p.level}`);
    expect(lines.indexOf('Spaceship Command 1')).toBeLessThan(lines.indexOf('Minmatar Frigate 1'));
    expect(lines.indexOf('Gunnery 1')).toBeLessThan(lines.indexOf('Small Projectile Turret 1'));
    expect(lines).toContain('Small Projectile Turret 2');
    expect(lines.indexOf('Small Projectile Turret 1')).toBeLessThan(lines.indexOf('Small Projectile Turret 2'));
    expect(r.body.planRecommended.length).toBeGreaterThanOrEqual(lines.length);
    expect(r.body.hasQueueScope).toBe(false);
    expect(calls.some((u) => u.includes('skillqueue'))).toBe(false);
  });

  it('asks for the scope before calling ESI, and a relogin on a dead token', async () => {
    sessionUserId = pilot;
    await giveToken(pilot, []);
    // The fit's own check needs the active character's skills: it says why not.
    const one = await request(app).get(`/api/doctrines/fits/${fitId}/check`);
    expect(one.status).toBe(409);
    expect(one.body).toEqual({ error: 'scope_missing', missing: [SCOPE.skills] });
    // The account-wide check still answers, with the reason and no badges.
    const r = await request(app).get('/api/doctrines/check');
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ fits: {}, fetchedAt: null, error: 'scope_missing' });
    expect(calls).toHaveLength(0);

    await db.query(`UPDATE users SET refresh_token = NULL WHERE id = $1`, [pilot]);
    expect((await request(app).get('/api/doctrines/check')).body.error).toBe('relogin_needed');
  });

  it('backs off after ESI reports the error limit', async () => {
    sessionUserId = pilot;
    esi['/characters/3002/skills/'] = { status: 500, body: {}, headers: { 'x-esi-error-limit-remain': '0', 'x-esi-error-limit-reset': '20' } };
    expect((await request(app).get('/api/doctrines/check')).body.error).toBe('esi_unavailable');
    clearPilotSkillsCache();
    const n = calls.length;
    const r = await request(app).get('/api/doctrines/check');
    expect(r.status).toBe(503);
    expect(r.body.error).toBe('esi_busy');
    expect(calls.length).toBe(n); // no request sent
  });

  it('does not check fits the pilot cannot see', async () => {
    const outsider = await seedUser({ characterId: 3003, corpId: 98000002 });
    await giveToken(outsider, [SCOPE.skills]);
    sessionUserId = outsider;
    expect((await request(app).get(`/api/doctrines/fits/${fitId}/check`)).status).toBe(404);
    expect((await request(app).get('/api/doctrines/check')).body).toEqual({ fits: {}, fetchedAt: null, error: null, characters: [] });
    expect(calls).toHaveLength(0);
  });
});

describe.skipIf(!dbReady)('alpha clones (integration)', () => {
  afterEach(() => { vi.restoreAllMocks(); });
  it('reports alpha state and skills that need Omega', async () => {
    await truncateAll();
    clearPilotSkillsCache();
    resetEsiBackoff();
    await seedMiniSde();
    await db.query(`INSERT INTO sde_alpha_caps VALUES (3301, 1), (3300, 5), (3329, 5), (3327, 5)`);
    const m = await seedUser({ characterId: 6001, corpId: CORP });
    const p = await seedUser({ characterId: 6002, corpId: CORP });
    await db.query(`INSERT INTO org_managers VALUES ('corp', $1, 6001)`, [CORP]);
    const app = makeApp();
    sessionUserId = m;
    const doc = (await request(app).post('/api/doctrines').send({ orgKind: 'corp', orgId: CORP, name: 'R' })).body.id;
    const fit = (await request(app).post(`/api/doctrines/${doc}/fits`).send({ eft: RIFTER })).body.id;
    await giveToken(p, [SCOPE.skills]);
    esi = {
      // Trained Small Projectile Turret 3 but can only use 1: an alpha.
      '/characters/6002/skills/': { body: { skills: [{ skill_id: 3301, active_skill_level: 1, trained_skill_level: 3, skillpoints_in_skill: 8000 }] } },
      '/characters/6002/attributes/': { body: { charisma: 17, intelligence: 20, memory: 20, perception: 27, willpower: 21 } },
    };
    mockEsi();
    sessionUserId = p;
    const r = await request(app).get(`/api/doctrines/fits/${fit}/check`);
    expect(r.body).toMatchObject({ status: 'missing', clone: 'alpha', minNeedsOmega: true });
    expect(r.body.missingMin.find((g: { skillId: number }) => g.skillId === 3301)).toMatchObject({ have: 1, need: 2, needsOmega: true, trainSeconds: 0 });
  });
});

describe.skipIf(!dbReady)('save to EVE (integration)', () => {
  let app: express.Express;
  let pilot: number, fitId: number;
  let sent: { url: string; init?: RequestInit }[];
  let esiStatus: number;
  const cfg = config as { saveFittings: boolean };

  beforeEach(async () => {
    await truncateAll();
    resetEsiBackoff();
    await seedMiniSde();
    const mgr = await seedUser({ characterId: 3001, corpId: CORP });
    pilot = await seedUser({ characterId: 3002, corpId: CORP });
    await db.query(`INSERT INTO org_managers VALUES ('corp', $1, 3001)`, [CORP]);
    app = makeApp();
    sessionUserId = mgr;
    const doc = (await request(app).post('/api/doctrines').send({ orgKind: 'corp', orgId: CORP, name: 'Rifters' })).body.id;
    fitId = (await request(app).post(`/api/doctrines/${doc}/fits`).send({ eft: `${RIFTER}\n\nWarrior II x2` })).body.id;
    sessionUserId = pilot;
    cfg.saveFittings = true;
    sent = [];
    esiStatus = 201;
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input: string | URL | Request, init?: RequestInit) => {
      sent.push({ url: String(input), init });
      return new Response(JSON.stringify({ fitting_id: 1 }), { status: esiStatus,
        headers: { 'content-type': 'application/json', 'x-esi-error-limit-remain': '100', 'x-esi-error-limit-reset': '30' } });
    });
  });
  afterEach(() => { vi.restoreAllMocks(); cfg.saveFittings = false; });

  const save = (body: unknown = {}) => request(app).post(`/api/doctrines/fits/${fitId}/save-to-eve`).send(body);

  it('saves the fit to the active character\'s fittings, slots, bays and cargo', async () => {
    await giveToken(pilot, [SCOPE.skills, SCOPE.writeFittings]);
    const r = await save();
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ saved: true, name: 'Fleet Rifter v1' });
    expect(sent).toHaveLength(1);
    expect(sent[0].url).toMatch(/\/characters\/3002\/fittings\/$/);
    expect(sent[0].init?.method).toBe('POST');
    expect((sent[0].init?.headers as Record<string, string>).Authorization).toBe('Bearer access');
    const body = JSON.parse(String(sent[0].init?.body));
    expect(body).toMatchObject({ name: 'Fleet Rifter v1', description: 'canIfly: Rifters', ship_type_id: 587 });
    expect(body.items).toEqual(expect.arrayContaining([
      { type_id: 2046, flag: 'LoSlot0', quantity: 1 }, { type_id: 2873, flag: 'HiSlot0', quantity: 1 },
      { type_id: 12608, flag: 'Cargo', quantity: 1 }, { type_id: 2488, flag: 'DroneBay', quantity: 2 },
    ]));
  });

  it('asks for the permission first, and never calls EVE without it', async () => {
    await giveToken(pilot, [SCOPE.skills]);
    const r = await save();
    expect(r.status).toBe(409);
    expect(r.body.error).toBe('scope_missing');
    expect(sent).toHaveLength(0);
  });

  it('says so when EVE refuses the fitting', async () => {
    await giveToken(pilot, [SCOPE.writeFittings]);
    esiStatus = 400;
    expect((await save()).body.error).toBe('esi_rejected');
  });

  it('is off unless the install turns it on, and hides other orgs\' fits', async () => {
    await giveToken(pilot, [SCOPE.writeFittings]);
    cfg.saveFittings = false;
    expect((await save()).status).toBe(404);
    cfg.saveFittings = true;
    sessionUserId = await seedUser({ characterId: 3009, corpId: 1234 });
    await giveToken(sessionUserId, [SCOPE.writeFittings]);
    expect((await save()).status).toBe(404);
    expect(sent).toHaveLength(0);
  });
});
