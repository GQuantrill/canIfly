import { db } from '../../db.js';
import { resolveRequiredSkills } from '../sde/requirements.js';
import { EftError, parseEft, type EftParsed } from './eft.js';
import { CATEGORY } from '../sde/parse.js';

export const CATEGORY_SHIP = CATEGORY.ship;
// Categories whose skill requirements count towards a fit's minimum skills:
// ship, module, charge, drone, implant (implants and boosters), subsystem,
// fighter. Anything else (cargo junk, commodities) is listed but adds none.
export const SKILL_CATEGORIES = new Set<number>([CATEGORY.ship, CATEGORY.module, CATEGORY.charge, CATEGORY.drone, CATEGORY.implant, CATEGORY.subsystem, CATEGORY.fighter]);
const CATEGORY_CHARGE = CATEGORY.charge;
const BAY_CATEGORIES = new Set<number>([CATEGORY.drone, CATEGORY.fighter]);

/**
 * Whether one EFT line's item counts towards the minimum skills. Fitted lines
 * (no "xN") count by category. "xN" lines are the drone bay or the cargo
 * hold: drones and fighters count when their whole section is drones and
 * fighters (the bay), ammo counts wherever it is (the fit is meant to fire
 * it), and anything else stacked is cargo (refit spares, drugs) and doesn't.
 */
function lineCounts(categoryId: number, stacked: boolean, inBay: boolean): boolean {
  if (!SKILL_CATEGORIES.has(categoryId)) return false;
  if (!stacked) return true;
  if (categoryId === CATEGORY_CHARGE) return true;
  return inBay && BAY_CATEGORIES.has(categoryId);
}

/**
 * Which EFT sections are the drone/fighter bay: every line in it is "xN"
 * and names a drone or fighter. One rule for skills and for stats.
 */
export function bayRule(lines: { section: number; name: string; stacked: boolean }[],
  find: (name: string) => TypeHit | undefined): (section: number) => boolean {
  const notBay = new Set<number>();
  for (const l of lines) {
    const whole = find(l.name);
    if (!l.stacked || !whole || !BAY_CATEGORIES.has(whole.categoryId)) notBay.add(l.section);
  }
  return (section) => !notBay.has(section);
}

export interface FitItem {
  typeId: number;
  name: string;      // CCP's spelling
  categoryId: number;
  qty: number;       // summed over every line naming this type
  /** How many are fitted in slots (lines without "xN"); the rest is bay/cargo. Missing on fits saved before it existed. */
  fitted?: number;
  countsForSkills: boolean; // true if ANY line naming this type counts (see lineCounts)
}

export interface UnknownLine {
  lineNo: number;
  text: string;
  reason: 'unknown_item' | 'unknown_charge' | 'too_long' | 'bad_header' | 'bad_quantity';
}

export interface RequiredSkill {
  skillId: number;
  name: string;
  level: number;
}

export interface ResolvedFit {
  ship: { typeId: number; name: string };
  fitName: string;
  items: FitItem[];
  unknown: UnknownLine[];
  skills: RequiredSkill[];
}

export class FitError extends Error {
  constructor(public code: 'unknown_ship' | 'not_a_ship', public detail: string) {
    super(code);
  }
}

export interface TypeHit { id: number; name: string; categoryId: number }

// One query for every candidate name. Lookups are case-insensitive; when a
// name exists more than once, a published type wins, then the lowest id.
export async function lookupNames(names: Iterable<string>): Promise<Map<string, TypeHit>> {
  const keys = [...new Set([...names].map((n) => n.toLowerCase()))];
  if (keys.length === 0) return new Map();
  const { rows } = await db.query<{ key: string; id: number; name: string; category_id: number }>(
    `SELECT DISTINCT ON (lower(t.name)) lower(t.name) AS key, t.id, t.name, g.category_id
       FROM sde_types t JOIN sde_groups g ON g.id = t.group_id
      WHERE lower(t.name) = ANY($1::text[])
      ORDER BY lower(t.name), t.published DESC, t.id`,
    [keys],
  );
  return new Map(rows.map((r) => [r.key, { id: r.id, name: r.name, categoryId: r.category_id }]));
}

// "Module, Charge" -> ["Module", "Charge"]; split on the LAST ", " because
// a few (cargo-only) item names contain a comma themselves.
export function splitCharge(name: string): [string, string] | null {
  const at = name.lastIndexOf(', ');
  if (at <= 0) return null;
  const mod = name.slice(0, at).trim();
  const charge = name.slice(at + 2).trim();
  return mod && charge ? [mod, charge] : null;
}

/** Resolve parsed EFT against the SDE; `skills: false` skips the required-skills lookup (left empty). */
export async function resolveParsed(p: EftParsed, opts: { skills?: boolean } = {}): Promise<ResolvedFit> {
  const candidates = [p.shipName];
  for (const l of p.lines) {
    candidates.push(l.name);
    const split = splitCharge(l.name);
    if (split) candidates.push(...split);
  }
  const hits = await lookupNames(candidates);
  const find = (n: string) => hits.get(n.toLowerCase());

  const ship = find(p.shipName);
  if (!ship) throw new FitError('unknown_ship', p.shipName);
  if (ship.categoryId !== CATEGORY_SHIP) throw new FitError('not_a_ship', ship.name);

  const unknown: UnknownLine[] = p.problems.map((x) => ({ lineNo: x.lineNo, text: x.text, reason: x.reason }));
  const byType = new Map<number, FitItem>();
  const add = (hit: TypeHit, qty: number, counts: boolean, fitted: number) => {
    const cur = byType.get(hit.id);
    if (cur) { cur.qty += qty; cur.fitted = (cur.fitted ?? 0) + fitted; cur.countsForSkills ||= counts; }
    else byType.set(hit.id, { typeId: hit.id, name: hit.name, categoryId: hit.categoryId, qty, fitted, countsForSkills: counts });
  };

  const isBay = bayRule(p.lines, find);

  for (const l of p.lines) {
    const inBay = isBay(l.section);
    const whole = find(l.name);
    if (whole) { add(whole, l.qty, lineCounts(whole.categoryId, l.stacked, inBay), l.stacked ? 0 : l.qty); continue; }
    const split = splitCharge(l.name);
    const mod = split && find(split[0]);
    if (!split || !mod) {
      unknown.push({ lineNo: l.lineNo, text: l.name, reason: 'unknown_item' });
      continue;
    }
    add(mod, l.qty, lineCounts(mod.categoryId, l.stacked, inBay), l.stacked ? 0 : l.qty);
    const charge = find(split[1]);
    // A loaded charge: fitted, so it counts like one.
    if (charge) add(charge, 1, lineCounts(charge.categoryId, false, false), 0);
    else unknown.push({ lineNo: l.lineNo, text: split[1], reason: 'unknown_charge' });
  }

  const items = [...byType.values()];
  const reqs = opts.skills === false ? new Map<number, number>()
    : await resolveRequiredSkills([ship.id, ...items.filter((i) => i.countsForSkills).map((i) => i.typeId)]);
  const skills: RequiredSkill[] = [];
  if (reqs.size > 0) {
    const { rows } = await db.query<{ id: number; name: string }>(
      `SELECT id, name FROM sde_types WHERE id = ANY($1::int[])`, [[...reqs.keys()]]);
    const names = new Map(rows.map((r) => [r.id, r.name]));
    for (const [skillId, level] of reqs) skills.push({ skillId, name: names.get(skillId) ?? `#${skillId}`, level });
    skills.sort((a, b) => a.name.localeCompare(b.name));
  }

  unknown.sort((a, b) => a.lineNo - b.lineNo);
  return { ship: { typeId: ship.id, name: ship.name }, fitName: p.fitName, items, unknown, skills };
}

/** Parse EFT text and resolve it against the SDE. Throws EftError / FitError. */
export async function resolveEft(text: string): Promise<ResolvedFit> {
  return resolveParsed(parseEft(text));
}

export const MAX_OPTIONAL_CHARS = 5_000;
export const MAX_OPTIONAL_LINES = 100;

export interface OptionalItems { items: FitItem[]; unknown: UnknownLine[] }

/**
 * A fit's optional items: EFT item lines (no header) the fit may carry. They
 * are read as if pasted under the fit's own ship, so "Module, Charge", "xN"
 * and mutation blocks work as in a fit. Their skills never count. Line
 * numbers are the pasted text's own. Throws EftError when too large.
 */
export async function resolveOptional(shipName: string, text: string): Promise<OptionalItems> {
  if (!text.trim()) return { items: [], unknown: [] };
  if (text.length > MAX_OPTIONAL_CHARS || text.split('\n').length > MAX_OPTIONAL_LINES) throw new EftError('too_large');
  // Optional items' skills never count: don't look them up.
  const r = await resolveParsed(parseEft(`[${shipName}, optional]\n${text}`), { skills: false });
  return {
    items: r.items.map((i) => ({ ...i, countsForSkills: false })),
    unknown: r.unknown.map((u) => ({ ...u, lineNo: u.lineNo - 1 })),
  };
}
