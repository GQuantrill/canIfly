// Pure parsers for CCP's JSONL SDE (one JSON object per line, keyed by
// `_key`). No I/O here, so the rules are unit-tested without a zip or a DB.
// A line that doesn't parse or lacks a required field yields null and is
// counted by the importer, never thrown.

/** SDE category ids the app uses by name. */
export const CATEGORY = { ship: 6, module: 7, charge: 8, skill: 16, drone: 18, implant: 20, subsystem: 32, fighter: 87 } as const;
export const SKILL_CATEGORY_ID = CATEGORY.skill;

// requiredSkillN -> requiredSkillNLevel. The ids are not in order (5 and 6
// are 1289/1290 but their levels are 1287/1288), so they are paired by name.
export const REQUIRED_SKILL_ATTRS: readonly (readonly [skill: number, level: number])[] = [
  [182, 277],   // requiredSkill1
  [183, 278],   // requiredSkill2
  [184, 279],   // requiredSkill3
  [1285, 1286], // requiredSkill4
  [1289, 1287], // requiredSkill5
  [1290, 1288], // requiredSkill6
];
export const ATTR_PRIMARY = 180;
export const ATTR_SECONDARY = 181;
export const ATTR_SKILL_RANK = 275; // skillTimeConstant

export interface CategoryRow { id: number; name: string; published: boolean }
export interface GroupRow { id: number; categoryId: number; name: string; published: boolean }
export interface TypeRow {
  id: number; groupId: number; name: string; published: boolean; metaGroupId: number | null;
  /** Physical values kept in types.jsonl rather than dogma; null when absent. */
  mass: number | null; capacity: number | null; volume: number | null; radius: number | null;
}
export interface SkillReq { skillId: number; level: number }
export type SlotKind = 'high' | 'mid' | 'low' | 'rig' | 'subsystem';

/** Slots a type provides: a hull's own, or what a T3 subsystem adds. */
export interface SlotCounts { high: number; mid: number; low: number; rig: number }

export interface TypeDogma {
  typeId: number;
  requirements: SkillReq[];
  rank: number | null;
  primaryAttribute: number | null;
  secondaryAttribute: number | null;
  /** The slot a module goes in, from its dogma effects; null if none. */
  slot: SlotKind | null;
  /** Hull slot counts, or a subsystem's slot modifiers; null if neither. */
  slotCounts: SlotCounts | null;
}

// Dogma effects that put a module in a slot.
const SLOT_EFFECTS = new Map<number, SlotKind>([[11, 'low'], [12, 'high'], [13, 'mid'], [2663, 'rig'], [3772, 'subsystem']]);
// Hull attributes: hiSlots, medSlots, lowSlots, rigSlots.
const HULL_SLOT_ATTRS = { high: 14, mid: 13, low: 12, rig: 1137 } as const;
// T3 subsystem attributes: hi/med/lowSlotModifier.
const SUBSYSTEM_SLOT_ATTRS = { high: 1374, mid: 1375, low: 1376 } as const;

export type Obj = Record<string, unknown>;

export function parseObj(line: string): Obj | null {
  try {
    const o: unknown = JSON.parse(line);
    return o && typeof o === 'object' && !Array.isArray(o) ? (o as Obj) : null;
  } catch {
    return null;
  }
}

function posInt(v: unknown): number | null {
  return typeof v === 'number' && Number.isInteger(v) && v > 0 ? v : null;
}

function nonNegInt(v: unknown): number | null {
  return typeof v === 'number' && Number.isInteger(v) && v >= 0 ? v : null;
}

function enName(v: unknown): string | null {
  if (!v || typeof v !== 'object') return null;
  const en = (v as Obj).en;
  return typeof en === 'string' ? en.trim() : null;
}

export function parseCategory(line: string): CategoryRow | null {
  const o = parseObj(line);
  const id = o && nonNegInt(o._key);
  const name = o && enName(o.name);
  if (id == null || name === null) return null;
  return { id, name, published: o!.published === true };
}

export function parseGroup(line: string): GroupRow | null {
  const o = parseObj(line);
  const id = o && nonNegInt(o._key);
  const categoryId = o && nonNegInt(o.categoryID);
  const name = o && enName(o.name);
  if (id == null || categoryId == null || name === null) return null;
  return { id, categoryId, name, published: o!.published === true };
}

export function parseType(line: string): TypeRow | null {
  const o = parseObj(line);
  const id = o && nonNegInt(o._key);
  const groupId = o && nonNegInt(o.groupID);
  const name = o && enName(o.name);
  if (id == null || groupId == null || name === null || name === '') return null;
  const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : null);
  return {
    id, groupId, name, published: o!.published === true, metaGroupId: posInt(o!.metaGroupID),
    mass: num(o!.mass), capacity: num(o!.capacity), volume: num(o!.volume), radius: num(o!.radius),
  };
}

// ---- Dogma (for the fitting stats engine) ----------------------------------

export interface DogmaAttributeRow { id: number; name: string; defaultValue: number; stackable: boolean; highIsGood: boolean }

/** dogmaAttributes.jsonl: { _key, name, defaultValue, stackable, highIsGood, ... } */
export function parseDogmaAttribute(line: string): DogmaAttributeRow | null {
  const o = parseObj(line);
  const id = o && nonNegInt(o._key);
  if (id == null || typeof o!.name !== 'string') return null;
  const dv = o!.defaultValue;
  return {
    id, name: o!.name.slice(0, 100),
    defaultValue: typeof dv === 'number' && Number.isFinite(dv) ? dv : 0,
    stackable: o!.stackable !== false,
    highIsGood: o!.highIsGood !== false,
  };
}

export interface DogmaModifier {
  func: string;
  domain: string | null;
  modifiedAttributeID: number;
  modifyingAttributeID: number;
  operation: number;
  groupID?: number;
  skillTypeID?: number;
}

export interface DogmaEffectRow {
  id: number;
  name: string;
  category: number;
  durationAttributeID: number | null;
  dischargeAttributeID: number | null;
  rangeAttributeID: number | null;
  falloffAttributeID: number | null;
  modifiers: DogmaModifier[];
}

const MODIFIER_FUNCS = new Set(['ItemModifier', 'LocationModifier', 'LocationGroupModifier', 'LocationRequiredSkillModifier', 'OwnerRequiredSkillModifier']);

/** dogmaEffects.jsonl: keeps the effect category, cycle attributes and the modifiers the engine understands. */
export function parseDogmaEffect(line: string): DogmaEffectRow | null {
  const o = parseObj(line);
  const id = o && nonNegInt(o._key);
  if (id == null || typeof o!.name !== 'string') return null;
  const int = (v: unknown) => (typeof v === 'number' && Number.isInteger(v) ? v : null);
  const modifiers: DogmaModifier[] = [];
  for (const m of Array.isArray(o!.modifierInfo) ? o!.modifierInfo as unknown[] : []) {
    if (!m || typeof m !== 'object') continue;
    const x = m as Obj;
    const modified = int(x.modifiedAttributeID);
    const modifying = int(x.modifyingAttributeID);
    const op = int(x.operation);
    if (typeof x.func !== 'string' || !MODIFIER_FUNCS.has(x.func) || modified === null || modifying === null || op === null) continue;
    const mod: DogmaModifier = { func: x.func, domain: typeof x.domain === 'string' ? x.domain : null, modifiedAttributeID: modified, modifyingAttributeID: modifying, operation: op };
    const g = int(x.groupID); if (g !== null) mod.groupID = g;
    const sk = int(x.skillTypeID); if (sk !== null) mod.skillTypeID = sk;
    modifiers.push(mod);
  }
  return {
    id, name: o!.name.slice(0, 200), category: int(o!.effectCategoryID) ?? 0,
    durationAttributeID: int(o!.durationAttributeID), dischargeAttributeID: int(o!.dischargeAttributeID),
    rangeAttributeID: int(o!.rangeAttributeID), falloffAttributeID: int(o!.falloffAttributeID), modifiers,
  };
}

export interface DbuffRow {
  id: number;
  aggregate: 'max' | 'min';
  /** Dogma operation code (6 = post-percent and so on). */
  operation: number;
  item: number[];
  location: number[];
  locationGroup: { attr: number; groupId: number }[];
  locationSkill: { attr: number; skillId: number }[];
}

const DBUFF_OPS: Record<string, number> = { PreAssignment: -1, ModAdd: 2, PostMul: 4, PostPercent: 6, PostAssignment: 7 };

/** dbuffCollections.jsonl: what a fleet boost buff changes, and how buffs of one id combine. */
export function parseDbuff(line: string): DbuffRow | null {
  const o = parseObj(line);
  const id = o && nonNegInt(o._key);
  if (id == null) return null;
  const op = typeof o!.operationName === 'string' ? DBUFF_OPS[o!.operationName] : undefined;
  if (op === undefined) return null;
  const list = (v: unknown) => (Array.isArray(v) ? v : []).filter((x): x is Obj => !!x && typeof x === 'object');
  const attr = (x: Obj) => nonNegInt(x.dogmaAttributeID);
  return {
    id,
    aggregate: o!.aggregateMode === 'Minimum' ? 'min' : 'max',
    operation: op,
    item: list(o!.itemModifiers).flatMap((x) => { const a = attr(x); return a === null ? [] : [a]; }),
    location: list(o!.locationModifiers).flatMap((x) => { const a = attr(x); return a === null ? [] : [a]; }),
    locationGroup: list(o!.locationGroupModifiers).flatMap((x) => {
      const a = attr(x); const g = nonNegInt(x.groupID); return a === null || g === null ? [] : [{ attr: a, groupId: g }];
    }),
    locationSkill: list(o!.locationRequiredSkillModifiers).flatMap((x) => {
      const a = attr(x); const sk = nonNegInt(x.skillID); return a === null || sk === null ? [] : [{ attr: a, skillId: sk }];
    }),
  };
}

export interface FighterCharges { typeId: number; chargeCount: number; rearmSeconds: number }

/**
 * fighterAbilitiesByType.jsonl: a fighter's ability slots. Keeps the first slot that
 * has limited charges (a light fighter's missiles, a heavy's torpedoes or
 * bombs), for sustained fighter DPS. Null when no slot has charges.
 */
export function parseFighterAbilities(line: string): FighterCharges | null {
  const o = parseObj(line);
  const typeId = o && nonNegInt(o._key);
  if (typeId == null) return null;
  for (const k of ['abilitySlot0', 'abilitySlot1', 'abilitySlot2']) {
    const slot = o![k];
    const ch = slot && typeof slot === 'object' ? (slot as Obj).charges : null;
    if (!ch || typeof ch !== 'object') continue;
    const count = posInt((ch as Obj).chargeCount);
    const rearm = (ch as Obj).rearmTimeSeconds;
    if (count && typeof rearm === 'number' && Number.isFinite(rearm) && rearm >= 0) return { typeId, chargeCount: count, rearmSeconds: rearm };
  }
  return null;
}

export interface TypeDogmaRaw { typeId: number; attrs: Record<number, number>; effects: number[] }

/** Every attribute and effect of one typeDogma line, for the stats engine. */
export function parseTypeDogmaRaw(line: string | Obj | null): TypeDogmaRaw | null {
  const o = typeof line === 'string' ? parseObj(line) : line;
  const typeId = o && nonNegInt(o._key);
  if (typeId == null) return null;
  const attrs: Record<number, number> = {};
  for (const a of Array.isArray(o!.dogmaAttributes) ? o!.dogmaAttributes as unknown[] : []) {
    const x = a && typeof a === 'object' ? a as Obj : null;
    if (x && typeof x.attributeID === 'number' && typeof x.value === 'number' && Number.isFinite(x.value)) attrs[x.attributeID] = x.value;
  }
  const effects: number[] = [];
  for (const e of Array.isArray(o!.dogmaEffects) ? o!.dogmaEffects as unknown[] : []) {
    const id = e && typeof e === 'object' ? (e as Obj).effectID : undefined;
    if (typeof id === 'number' && Number.isInteger(id)) effects.push(id);
  }
  return { typeId, attrs, effects };
}

// Pulls the skill requirements and (for skills) training data out of one
// typeDogma line. Returns null when the type has none of them, so the importer
// can skip the bulk of typeDogma.jsonl without storing anything.
export function parseTypeDogma(line: string | Obj | null): TypeDogma | null {
  const o = typeof line === 'string' ? parseObj(line) : line;
  const typeId = o && nonNegInt(o._key);
  if (typeId == null || !Array.isArray(o!.dogmaAttributes)) return null;

  const attrs = new Map<number, number>();
  for (const a of o!.dogmaAttributes as unknown[]) {
    if (!a || typeof a !== 'object') continue;
    const id = (a as Obj).attributeID;
    const value = (a as Obj).value;
    if (typeof id === 'number' && typeof value === 'number' && Number.isFinite(value)) attrs.set(id, value);
  }

  // The same skill twice (it happens on a few items) keeps the higher level.
  const byskill = new Map<number, number>();
  for (const [skillAttr, levelAttr] of REQUIRED_SKILL_ATTRS) {
    const skillId = posInt(attrs.get(skillAttr));
    const level = attrs.get(levelAttr);
    if (skillId === null || level === undefined) continue;
    const lvl = Math.round(level);
    if (lvl < 1 || lvl > 5) continue;
    byskill.set(skillId, Math.max(byskill.get(skillId) ?? 0, lvl));
  }
  const requirements = [...byskill].map(([skillId, level]) => ({ skillId, level }));

  const rankRaw = attrs.get(ATTR_SKILL_RANK);
  const rank = rankRaw !== undefined && rankRaw > 0 ? rankRaw : null;
  const primaryAttribute = posInt(attrs.get(ATTR_PRIMARY));
  const secondaryAttribute = posInt(attrs.get(ATTR_SECONDARY));

  let slot: SlotKind | null = null;
  for (const e of Array.isArray(o!.dogmaEffects) ? o!.dogmaEffects as unknown[] : []) {
    const id = e && typeof e === 'object' ? (e as Obj).effectID : undefined;
    if (typeof id === 'number' && SLOT_EFFECTS.has(id)) { slot = SLOT_EFFECTS.get(id)!; break; }
  }

  const count = (id: number) => {
    const v = attrs.get(id);
    return v !== undefined && v >= 0 && v <= 20 ? Math.round(v) : 0;
  };
  let slotCounts: SlotCounts | null = null;
  if (Object.values(HULL_SLOT_ATTRS).some((id) => attrs.has(id))) {
    slotCounts = { high: count(HULL_SLOT_ATTRS.high), mid: count(HULL_SLOT_ATTRS.mid), low: count(HULL_SLOT_ATTRS.low), rig: count(HULL_SLOT_ATTRS.rig) };
  } else if (slot === 'subsystem') {
    slotCounts = { high: count(SUBSYSTEM_SLOT_ATTRS.high), mid: count(SUBSYSTEM_SLOT_ATTRS.mid), low: count(SUBSYSTEM_SLOT_ATTRS.low), rig: 0 };
  }

  if (requirements.length === 0 && rank === null && slot === null && slotCounts === null) return null;
  return { typeId, requirements, rank, primaryAttribute, secondaryAttribute, slot, slotCounts };
}

// `.../eve-online-static-data-3851707-jsonl.zip` -> "3851707".
export function parseBuildFromUrl(s: string): string | null {
  return /static-data-(\d{1,12})-jsonl/.exec(s)?.[1] ?? null;
}

// _sde.jsonl: {"_key": "sde", "buildNumber": 3851707, ...}
export function parseSdeInfo(line: string): string | null {
  const o = parseObj(line);
  return o && o._key === 'sde' && posInt(o.buildNumber) ? String(o.buildNumber) : null;
}

// cloneGrades.jsonl: {"_key": 1, "name": "Alpha Caldari", "skills": [{"typeID": 3300, "level": 5}, ...]}
export function parseCloneGrade(line: string): { skillId: number; level: number }[] | null {
  const o = parseObj(line);
  if (!o || !Array.isArray(o.skills)) return null;
  const out: { skillId: number; level: number }[] = [];
  for (const s of o.skills as unknown[]) {
    if (!s || typeof s !== 'object') continue;
    const skillId = posInt((s as Obj).typeID);
    const level = (s as Obj).level;
    if (skillId === null || typeof level !== 'number' || !Number.isInteger(level) || level < 0 || level > 5) continue;
    out.push({ skillId, level });
  }
  return out;
}
