import { describe, it, expect, beforeEach } from 'vitest';
import { ensureIntegrationDb, truncateAll } from '../../test/integrationDb.js';
import { db } from '../../db.js';
import { importSde, type SdeSource } from './importer.js';
import { resolveRequiredSkills } from './requirements.js';

const dbReady = await ensureIntegrationDb();

const j = (o: unknown) => JSON.stringify(o);
const name = (en: string) => ({ en, de: `${en} (de)` });
const req = (pairs: [number, number][]) => {
  const attrs = [[182, 277], [183, 278], [184, 279], [1285, 1286], [1289, 1287], [1290, 1288]];
  return pairs.flatMap(([skill, level], i) => [
    { attributeID: attrs[i][0], value: skill }, { attributeID: attrs[i][1], value: level },
  ]);
};

// A tiny SDE: a ship (500) needing Frigate (10) at 3; Frigate needs
// Spaceship Command (11) at 1; a gun (600) needing Gunnery (12) at 2 and
// Spaceship Command at 4. Skills 10-12 are in the skill category (16).
function fakeSde(build: number, extra: { types?: string[] } = {}): SdeSource {
  const files: Record<string, string[]> = {
    '_sde.jsonl': [j({ _key: 'sde', buildNumber: build })],
    'categories.jsonl': [j({ _key: 6, name: name('Ship'), published: true }), j({ _key: 16, name: name('Skill'), published: true })],
    'groups.jsonl': [
      j({ _key: 25, categoryID: 6, name: name('Frigate'), published: true }),
      j({ _key: 257, categoryID: 16, name: name('Spaceship Command'), published: true }),
      j({ _key: 53, categoryID: 7, name: name('Energy Weapon'), published: true }),
    ],
    'types.jsonl': [
      j({ _key: 500, groupID: 25, name: name('Test Frigate'), published: true, metaGroupID: 1, mass: 1000000 }),
      j({ _key: 600, groupID: 53, name: name('Test Gun'), published: true }),
      j({ _key: 10, groupID: 257, name: name('Frigate Skill'), published: true }),
      j({ _key: 11, groupID: 257, name: name('Spaceship Command'), published: true }),
      j({ _key: 12, groupID: 257, name: name('Gunnery'), published: true }),
      'this line is broken',
      ...(extra.types ?? []),
    ],
    'typeDogma.jsonl': [
      j({ _key: 500, dogmaAttributes: [...req([[10, 3]]), { attributeID: 37, value: 300 }], dogmaEffects: [{ effectID: 7, isDefault: false }] }),
      j({ _key: 600, dogmaAttributes: req([[12, 2], [11, 4]]) }),
      j({ _key: 10, dogmaAttributes: [...req([[11, 1]]), { attributeID: 275, value: 2 }, { attributeID: 180, value: 167 }, { attributeID: 181, value: 168 }] }),
      j({ _key: 11, dogmaAttributes: [{ attributeID: 275, value: 1 }, { attributeID: 180, value: 167 }, { attributeID: 181, value: 168 }] }),
      j({ _key: 12, dogmaAttributes: [{ attributeID: 275, value: 1 }, { attributeID: 180, value: 167 }, { attributeID: 181, value: 168 }] }),
      j({ _key: 999, dogmaAttributes: req([[11, 5]]) }), // type not in types.jsonl: ignored
    ],
    'dogmaAttributes.jsonl': [
      j({ _key: 4, name: 'mass', defaultValue: 0, stackable: false, highIsGood: true }),
      j({ _key: 37, name: 'maxVelocity', defaultValue: 0, stackable: false, highIsGood: true }),
    ],
    'dogmaEffects.jsonl': [
      j({ _key: 7, name: 'speedBonus', effectCategoryID: 0, modifierInfo: [
        { func: 'ItemModifier', domain: 'shipID', modifiedAttributeID: 37, modifyingAttributeID: 20, operation: 6 },
        { func: 'EffectStopper', domain: 'target' },
      ] }),
    ],
    'dbuffCollections.jsonl': [
      j({ _key: 10, aggregateMode: 'Minimum', operationName: 'PostPercent', itemModifiers: [{ dogmaAttributeID: 271 }],
        locationGroupModifiers: [{ dogmaAttributeID: 20, groupID: 46 }] }),
      j({ _key: 11, aggregateMode: 'Maximum', operationName: 'Teleport' }), // unknown operation: skipped
    ],
    'fighterAbilitiesByType.jsonl': [
      j({ _key: 500, abilitySlot0: { abilityID: 22 }, abilitySlot2: { abilityID: 33, charges: { chargeCount: 18, rearmTimeSeconds: 4 } } }),
      j({ _key: 600, abilitySlot0: { abilityID: 22 } }), // no charged ability
    ],
    'cloneGrades.jsonl': [
      j({ _key: 1, name: 'Alpha Caldari', skills: [{ typeID: 11, level: 4 }, { typeID: 12, level: 2 }] }),
      j({ _key: 2, name: 'Alpha Minmatar', skills: [{ typeID: 11, level: 3 }, { typeID: 10, level: 5 }] }),
    ],
  };
  return {
    async *lines(file) {
      if (!files[file]) throw new Error(`${file} not found`);
      yield* files[file];
    },
  };
}

async function withClient<T>(fn: (c: import('pg').PoolClient) => Promise<T>): Promise<T> {
  const c = await db.connect();
  try { return await fn(c); } finally { c.release(); }
}

describe.skipIf(!dbReady)('SDE import (integration)', () => {
  beforeEach(truncateAll);

  it('imports dogma for the stats engine', async () => {
    await withClient((c) => importSde(c, fakeSde(111), 1));
    const { rows: [ship] } = await db.query(`SELECT attrs, effects FROM sde_type_dogma WHERE type_id = 500`);
    expect(ship.attrs).toMatchObject({ 4: 1000000, 37: 300 });
    expect(ship.effects).toEqual([7]);
    const { rows: [eff] } = await db.query(`SELECT name, category, modifiers FROM sde_dogma_effects WHERE id = 7`);
    expect(eff).toEqual({ name: 'speedBonus', category: 0, modifiers: [
      { func: 'ItemModifier', domain: 'shipID', modifiedAttributeID: 37, modifyingAttributeID: 20, operation: 6 }] });
    const { rows: buffs } = await db.query(`SELECT id, aggregate, operation, modifiers FROM sde_dbuffs`);
    expect(buffs).toEqual([{ id: 10, aggregate: 'min', operation: 6,
      modifiers: { item: [271], location: [], locationGroup: [{ attr: 20, groupId: 46 }], locationSkill: [] } }]);
    const { rows: fc } = await db.query(`SELECT type_id, charge_count, rearm_seconds FROM sde_fighter_charges`);
    expect(fc).toEqual([{ type_id: 500, charge_count: 18, rearm_seconds: 4 }]);
    const { rows: attrs } = await db.query(`SELECT id, stackable FROM sde_dogma_attributes ORDER BY id`);
    expect(attrs).toEqual([{ id: 4, stackable: false }, { id: 37, stackable: false }]);
  });

  it('imports types, requirements, skills and the build number', async () => {
    const r = await withClient((c) => importSde(c, fakeSde(111), 1));
    expect(r).toMatchObject({ build: '111', types: 5, groups: 3, categories: 2, typeSkills: 4, skills: 3, alphaCaps: 3, badLines: 2 }); // the broken type line and the unknown buff
    const { rows: caps } = await db.query(`SELECT skill_id, level FROM sde_alpha_caps ORDER BY skill_id`);
    expect(caps).toEqual([{ skill_id: 10, level: 5 }, { skill_id: 11, level: 4 }, { skill_id: 12, level: 2 }]);

    const { rows: t } = await db.query(`SELECT id, name, published, meta_group_id FROM sde_types WHERE lower(name) = 'test frigate'`);
    expect(t).toEqual([{ id: 500, name: 'Test Frigate', published: true, meta_group_id: 1 }]);
    const { rows: s } = await db.query(`SELECT * FROM sde_skills WHERE type_id = 10`);
    expect(s).toEqual([{ type_id: 10, rank: 2, primary_attribute: 167, secondary_attribute: 168 }]);
    const { rows: m } = await db.query(`SELECT value FROM sde_meta WHERE key = 'sde_version'`);
    expect(m[0].value).toBe('111');
  });

  it('replaces everything on re-import, dropping removed types', async () => {
    await withClient((c) => importSde(c, fakeSde(111, { types: [j({ _key: 700, groupID: 25, name: name('Old Ship') })] }), 1));
    await withClient((c) => importSde(c, fakeSde(112), 1));
    const { rows } = await db.query(`SELECT count(*)::int AS n FROM sde_types WHERE id = 700`);
    expect(rows[0].n).toBe(0);
    const { rows: m } = await db.query(`SELECT value FROM sde_meta WHERE key = 'sde_version'`);
    expect(m[0].value).toBe('112');
  });

  it('refuses a suspiciously small SDE and keeps the old data', async () => {
    await withClient((c) => importSde(c, fakeSde(111), 1));
    await expect(withClient((c) => importSde(c, fakeSde(112), 10_000))).rejects.toThrow(/only 5 types/);
    const { rows } = await db.query(`SELECT count(*)::int AS n FROM sde_types`);
    expect(rows[0].n).toBe(5);
  });

  it('resolves prerequisites recursively, keeping the highest level', async () => {
    await withClient((c) => importSde(c, fakeSde(111), 1));
    expect(await resolveRequiredSkills([500])).toEqual(new Map([[10, 3], [11, 1]]));
    // The gun wants Spaceship Command 4, which beats the frigate chain's 1.
    expect(await resolveRequiredSkills([500, 600, 600])).toEqual(new Map([[10, 3], [11, 4], [12, 2]]));
    expect(await resolveRequiredSkills([])).toEqual(new Map());
  });

  it('terminates on a prerequisite cycle', async () => {
    await db.query(`INSERT INTO sde_type_skills (type_id, skill_id, level) VALUES (1, 2, 1), (2, 3, 2), (3, 2, 5)`);
    expect(await resolveRequiredSkills([1])).toEqual(new Map([[2, 5], [3, 2]]));
  });
});
