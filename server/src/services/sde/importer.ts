import type { PoolClient } from 'pg';
import { CATEGORY,
  parseCategory, parseGroup, parseType, parseTypeDogma, parseSdeInfo, parseCloneGrade, SKILL_CATEGORY_ID,
  parseDogmaAttribute, parseDogmaEffect, parseTypeDogmaRaw, parseObj, parseDbuff, parseFighterAbilities,
  type CategoryRow, type GroupRow, type TypeRow, type SkillReq, type SlotKind, type SlotCounts,
  type DogmaAttributeRow, type DogmaEffectRow, type TypeDogmaRaw, type DbuffRow, type FighterCharges,
} from './parse.js';

// Categories whose dogma the stats engine needs: ship, module, charge, skill,
// drone, implant, subsystem, fighter. Plus the character type itself.
const DOGMA_CATEGORIES = new Set<number>(Object.values(CATEGORY));
export const CHARACTER_TYPE_ID = 1373;
// types.jsonl values that dogma reads as attributes.
const TYPE_FIELD_ATTRS = { mass: 4, capacity: 38, volume: 161, radius: 162 } as const;

// Where the SDE lines come from: the CCP zip in production (zip.ts), plain
// arrays in tests.
export interface SdeSource {
  lines(file: string): AsyncIterable<string>;
}

export interface ImportResult {
  build: string;
  categories: number;
  groups: number;
  types: number;
  typeSkills: number;
  skills: number;
  alphaCaps: number;
  slots: number;
  dogmaTypes: number;
  badLines: number;
}

// Bump when the importer starts storing something new: installs whose stored
// format differs re-import on their next check even if CCP's build is the
// same. 2 = alpha clone caps.
// Also bumped when the fit skill rules change: recomputeAllFits runs after
// every import, so this re-checks stored fits on every install. 3 = cargo
// spares stopped counting. 4 = module slots and hull slot counts. 5 = dogma
// for the fitting stats. 6 = effect range/falloff attributes. 7 = fleet buffs.
// 8 = fighter ability charges.
export const IMPORT_FORMAT = '8';

// A real SDE has ~50k types. Far fewer means a truncated or wrong file, and
// importing it would wipe good data, so refuse. Tests pass a lower floor.
export const MIN_TYPES = 10_000;

interface Parsed {
  build: string;
  categories: CategoryRow[];
  groups: GroupRow[];
  types: TypeRow[];
  typeSkills: { typeId: number; req: SkillReq }[];
  skills: { typeId: number; rank: number; primary: number | null; secondary: number | null }[];
  alphaCaps: Map<number, number>;
  typeSlots: { typeId: number; slot: SlotKind }[];
  slotCounts: { typeId: number; counts: SlotCounts }[];
  dogmaAttributes: DogmaAttributeRow[];
  dogmaEffects: DogmaEffectRow[];
  typeDogma: TypeDogmaRaw[];
  dbuffs: DbuffRow[];
  fighterCharges: FighterCharges[];
  badLines: number;
}

async function collect<T>(src: AsyncIterable<string>, parse: (l: string) => T | null, onBad: () => void): Promise<T[]> {
  const out: T[] = [];
  for await (const line of src) {
    if (!line.trim()) continue;
    const row = parse(line);
    if (row === null) onBad(); else out.push(row);
  }
  return out;
}

export async function parseSde(source: SdeSource, minTypes = MIN_TYPES): Promise<Parsed> {
  let badLines = 0;
  const bad = () => { badLines++; };

  let build: string | null = null;
  for await (const line of source.lines('_sde.jsonl')) build ??= parseSdeInfo(line);
  if (!build) throw new Error('SDE has no build number (_sde.jsonl)');

  const categories = await collect(source.lines('categories.jsonl'), parseCategory, bad);
  const groups = await collect(source.lines('groups.jsonl'), parseGroup, bad);
  const types = await collect(source.lines('types.jsonl'), parseType, bad);
  if (types.length < minTypes) throw new Error(`SDE has only ${types.length} types; refusing to import`);

  const typeIds = new Set(types.map((t) => t.id));
  const groupCategory = new Map(groups.map((g) => [g.id, g.categoryId]));
  const isSkill = new Set(types.filter((t) => groupCategory.get(t.groupId) === SKILL_CATEGORY_ID).map((t) => t.id));
  const dogmaType = new Map(types
    .filter((t) => t.id === CHARACTER_TYPE_ID || DOGMA_CATEGORIES.has(groupCategory.get(t.groupId) ?? -1))
    .map((t) => [t.id, t]));
  const typeDogma: TypeDogmaRaw[] = [];

  // typeDogma lines with no skill data return null by design; only a line that
  // isn't JSON at all is bad, and parseTypeDogma can't tell those apart, so
  // typeDogma doesn't add to badLines.
  const typeSkills: Parsed['typeSkills'] = [];
  const skills: Parsed['skills'] = [];
  const typeSlots: Parsed['typeSlots'] = [];
  const slotCounts: Parsed['slotCounts'] = [];
  for await (const line of source.lines('typeDogma.jsonl')) {
    if (!line.trim()) continue;
    // The biggest file: JSON-parse each line once for both readers.
    const obj = parseObj(line);
    const raw = dogmaType.size ? parseTypeDogmaRaw(obj) : null;
    const t = raw && dogmaType.get(raw.typeId);
    if (raw && t) {
      for (const [field, attr] of Object.entries(TYPE_FIELD_ATTRS)) {
        const v = t[field as keyof typeof TYPE_FIELD_ATTRS];
        if (v !== null && raw.attrs[attr] === undefined) raw.attrs[attr] = v;
      }
      typeDogma.push(raw);
    }
    const d = parseTypeDogma(obj);
    if (!d || !typeIds.has(d.typeId)) continue;
    for (const req of d.requirements) typeSkills.push({ typeId: d.typeId, req });
    if (d.slot) typeSlots.push({ typeId: d.typeId, slot: d.slot });
    if (d.slotCounts) slotCounts.push({ typeId: d.typeId, counts: d.slotCounts });
    if (d.rank !== null && isSkill.has(d.typeId)) {
      skills.push({ typeId: d.typeId, rank: d.rank, primary: d.primaryAttribute, secondary: d.secondaryAttribute });
    }
  }

  // Alpha clone caps: the highest level any alpha grade allows per skill.
  const alphaCaps = new Map<number, number>();
  for (const g of await collect(source.lines('cloneGrades.jsonl'), parseCloneGrade, bad)) {
    for (const { skillId, level } of g) alphaCaps.set(skillId, Math.max(alphaCaps.get(skillId) ?? 0, level));
  }

  const dogmaAttributes = await collect(source.lines('dogmaAttributes.jsonl'), parseDogmaAttribute, bad);
  const dogmaEffects = await collect(source.lines('dogmaEffects.jsonl'), parseDogmaEffect, bad);
  const dbuffs = await collect(source.lines('dbuffCollections.jsonl'), parseDbuff, bad);
  // Most fighters have a charged ability; those without return null by design.
  const fighterCharges: FighterCharges[] = [];
  for await (const line of source.lines('fighterAbilitiesByType.jsonl')) {
    const f = line.trim() ? parseFighterAbilities(line) : null;
    if (f && typeIds.has(f.typeId)) fighterCharges.push(f);
  }

  return {
    build, categories, groups, types, typeSkills, skills, alphaCaps, typeSlots, slotCounts,
    dogmaAttributes, dogmaEffects, typeDogma, dbuffs, fighterCharges, badLines,
  };
}

async function insertBatched(client: PoolClient, table: string, cols: string[], rows: unknown[][], batch = 1000): Promise<void> {
  const n = cols.length;
  for (let i = 0; i < rows.length; i += batch) {
    const slice = rows.slice(i, i + batch);
    const values = slice.map((_, j) => `(${cols.map((__, k) => `$${j * n + k + 1}`).join(',')})`).join(',');
    await client.query(`INSERT INTO ${table} (${cols.join(',')}) VALUES ${values}`, slice.flat());
  }
}

// Replaces every SDE row in one transaction. DELETE (not TRUNCATE) so readers
// are never blocked: they keep seeing the old rows until COMMIT. Everything is
// parsed before the transaction opens, so it is never idle mid-transaction.
export async function writeSde(client: PoolClient, p: Parsed): Promise<void> {
  await client.query('BEGIN');
  try {
    for (const t of ['sde_fighter_charges', 'sde_dbuffs', 'sde_type_dogma', 'sde_dogma_effects', 'sde_dogma_attributes', 'sde_type_slots', 'sde_slot_counts', 'sde_alpha_caps', 'sde_type_skills', 'sde_skills', 'sde_types', 'sde_groups', 'sde_categories']) {
      await client.query(`DELETE FROM ${t}`);
    }
    await insertBatched(client, 'sde_categories', ['id', 'name', 'published'],
      p.categories.map((c) => [c.id, c.name, c.published]));
    await insertBatched(client, 'sde_groups', ['id', 'category_id', 'name', 'published'],
      p.groups.map((g) => [g.id, g.categoryId, g.name, g.published]));
    await insertBatched(client, 'sde_types', ['id', 'group_id', 'name', 'published', 'meta_group_id'],
      p.types.map((t) => [t.id, t.groupId, t.name, t.published, t.metaGroupId]));
    await insertBatched(client, 'sde_type_skills', ['type_id', 'skill_id', 'level'],
      p.typeSkills.map((s) => [s.typeId, s.req.skillId, s.req.level]));
    await insertBatched(client, 'sde_skills', ['type_id', 'rank', 'primary_attribute', 'secondary_attribute'],
      p.skills.map((s) => [s.typeId, s.rank, s.primary, s.secondary]));
    await insertBatched(client, 'sde_alpha_caps', ['skill_id', 'level'], [...p.alphaCaps]);
    await insertBatched(client, 'sde_type_slots', ['type_id', 'slot'], p.typeSlots.map((x) => [x.typeId, x.slot]));
    await insertBatched(client, 'sde_slot_counts', ['type_id', 'high', 'mid', 'low', 'rig'],
      p.slotCounts.map((x) => [x.typeId, x.counts.high, x.counts.mid, x.counts.low, x.counts.rig]));
    await insertBatched(client, 'sde_dogma_attributes', ['id', 'name', 'default_value', 'stackable', 'high_is_good'],
      p.dogmaAttributes.map((a) => [a.id, a.name, a.defaultValue, a.stackable, a.highIsGood]));
    await insertBatched(client, 'sde_dogma_effects', ['id', 'name', 'category', 'duration_attr', 'discharge_attr', 'range_attr', 'falloff_attr', 'modifiers'],
      p.dogmaEffects.map((e) => [e.id, e.name, e.category, e.durationAttributeID, e.dischargeAttributeID,
        e.rangeAttributeID, e.falloffAttributeID, JSON.stringify(e.modifiers)]));
    await insertBatched(client, 'sde_type_dogma', ['type_id', 'attrs', 'effects'],
      p.typeDogma.map((d) => [d.typeId, JSON.stringify(d.attrs), d.effects]), 500);
    await insertBatched(client, 'sde_dbuffs', ['id', 'aggregate', 'operation', 'modifiers'],
      p.dbuffs.map((b) => [b.id, b.aggregate, b.operation,
        JSON.stringify({ item: b.item, location: b.location, locationGroup: b.locationGroup, locationSkill: b.locationSkill })]));
    await insertBatched(client, 'sde_fighter_charges', ['type_id', 'charge_count', 'rearm_seconds'],
      p.fighterCharges.map((f) => [f.typeId, f.chargeCount, f.rearmSeconds]));
    await client.query(
      `INSERT INTO sde_meta (key, value, updated_at) VALUES ('sde_version', $1, NOW()), ('import_format', $2, NOW())
         ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()`,
      [p.build, IMPORT_FORMAT],
    );
    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  }
}

export async function importSde(client: PoolClient, source: SdeSource, minTypes = MIN_TYPES): Promise<ImportResult> {
  const p = await parseSde(source, minTypes);
  await writeSde(client, p);
  return {
    build: p.build,
    categories: p.categories.length,
    groups: p.groups.length,
    types: p.types.length,
    typeSkills: p.typeSkills.length,
    skills: p.skills.length,
    alphaCaps: p.alphaCaps.size,
    slots: p.typeSlots.length,
    dogmaTypes: p.typeDogma.length,
    badLines: p.badLines,
  };
}
