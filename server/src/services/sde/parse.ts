// Pure parsers for CCP's JSONL SDE (one JSON object per line, keyed by
// `_key`). No I/O here, so the rules are unit-tested without a zip or a DB.
// A line that doesn't parse or lacks a required field yields null and is
// counted by the importer, never thrown.

export const SKILL_CATEGORY_ID = 16;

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
export interface TypeRow { id: number; groupId: number; name: string; published: boolean; metaGroupId: number | null }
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

type Obj = Record<string, unknown>;

function parseObj(line: string): Obj | null {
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
  return { id, groupId, name, published: o!.published === true, metaGroupId: posInt(o!.metaGroupID) };
}

// Pulls the skill requirements and (for skills) training data out of one
// typeDogma line. Returns null when the type has none of them, so the importer
// can skip the bulk of typeDogma.jsonl without storing anything.
export function parseTypeDogma(line: string): TypeDogma | null {
  const o = parseObj(line);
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
