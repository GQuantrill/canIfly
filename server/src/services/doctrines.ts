import type { PoolClient } from 'pg';
import { db } from '../db.js';
import type { Org, OrgKind } from './access.js';
import { FitError, lookupNames, resolveEft, resolveOptional, splitCharge, type FitItem, type TypeHit } from './fits/resolve.js';
import { EftError, parseEft } from './fits/eft.js';

export const MAX_DOCTRINES_PER_ORG = 200;
export const MAX_FITS_PER_DOCTRINE = 50;
export const MAX_NAME = 100;
export const MAX_DESCRIPTION = 4000;

export interface LevelRow {
  skillId: number;
  required: number;
  min: number;
  recommended: number | null;
}

/**
 * New skill rows for a fit whose items changed. `computed` is what the new
 * items require. A level a manager raised above the old requirement is kept
 * (or lifted to the new requirement); an un-raised one follows the
 * requirement. Recommendations are kept unless they fall below the minimum.
 * Rows that end up needing nothing are dropped.
 */
export function mergeSkillLevels(old: LevelRow[], computed: Map<number, number>): LevelRow[] {
  const byId = new Map(old.map((r) => [r.skillId, r]));
  const ids = new Set([...byId.keys(), ...computed.keys()]);
  const out: LevelRow[] = [];
  for (const skillId of ids) {
    const o = byId.get(skillId);
    const required = computed.get(skillId) ?? 0;
    const raised = o !== undefined && o.min > o.required;
    const min = raised ? Math.max(o.min, required) : required;
    const rec = o?.recommended ?? null;
    const recommended = rec !== null && rec >= min && rec > 0 ? rec : null;
    if (min === 0 && recommended === null) continue;
    out.push({ skillId, required, min, recommended });
  }
  return out.sort((a, b) => a.skillId - b.skillId);
}

export interface DoctrineRow {
  id: number;
  orgKind: OrgKind;
  orgId: number;
  name: string;
  description: string;
  /** Optional group above doctrines (Shield, Armor...), null if none. */
  category: string | null;
}

export async function getDoctrine(id: number): Promise<DoctrineRow | null> {
  const { rows } = await db.query<DoctrineRow>(
    `SELECT id, org_kind AS "orgKind", org_id::float8 AS "orgId", name, description, category FROM doctrines WHERE id = $1`, [id]);
  return rows[0] ?? null;
}

/** The doctrine a fit belongs to, for access checks. */
export async function getFitDoctrine(fitId: number): Promise<DoctrineRow | null> {
  const { rows } = await db.query<DoctrineRow>(
    `SELECT d.id, d.org_kind AS "orgKind", d.org_id::float8 AS "orgId", d.name, d.description, d.category
       FROM fits f JOIN doctrines d ON d.id = f.doctrine_id WHERE f.id = $1`, [fitId]);
  return rows[0] ?? null;
}

export const inOrgs = (orgs: Org[], kind: OrgKind, id: number) => orgs.some((o) => o.kind === kind && o.id === id);

export async function readLevels(client: PoolClient | typeof db, fitId: number): Promise<LevelRow[]> {
  const { rows } = await client.query<LevelRow>(
    `SELECT skill_type_id AS "skillId", required_level AS required, min_level AS min, recommended_level AS recommended
       FROM fit_skill_levels WHERE fit_id = $1`, [fitId]);
  return rows;
}

export async function writeLevels(client: PoolClient, fitId: number, rows: LevelRow[]): Promise<void> {
  await client.query(`DELETE FROM fit_skill_levels WHERE fit_id = $1`, [fitId]);
  if (rows.length === 0) return;
  const values = rows.map((_, i) => `($1,$${i * 4 + 2},$${i * 4 + 3},$${i * 4 + 4},$${i * 4 + 5})`).join(',');
  await client.query(
    `INSERT INTO fit_skill_levels (fit_id, skill_type_id, required_level, min_level, recommended_level) VALUES ${values}`,
    [fitId, ...rows.flatMap((r) => [r.skillId, r.required, r.min, r.recommended])],
  );
}

export async function withTx<T>(fn: (c: PoolClient) => Promise<T>): Promise<T> {
  const c = await db.connect();
  try {
    await c.query('BEGIN');
    const out = await fn(c);
    await c.query('COMMIT');
    return out;
  } catch (err) {
    await c.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    c.release();
  }
}

export interface FitDetail {
  id: number;
  doctrineId: number;
  name: string;
  ship: { typeId: number; name: string };
  eft: string;
  items: FitItem[];
  /** The fit's role in its doctrine (DPS, Logi...), null if none set. */
  role: string | null;
  /** Slot layout for the fitting view; null when the SDE has no slot data for the hull. */
  layout: FitLayout | null;
  /** group: the skill's SDE group (Drones, Gunnery...), '' if unknown. */
  skills: (LevelRow & { name: string; group: string })[];
  updatedAt: string;
  /** Items the fit may also carry (pasted text and what it names); their skills don't count. */
  optional: { eft: string; items: FitItem[] };
}

export type SlotKind = 'high' | 'mid' | 'low' | 'rig' | 'subsystem';
type Mod = {
  typeId: number; name: string;
  /** "<EFT line>.<copy>": names this module when asking for stats with module states. */
  key: string;
  /** Has an activated effect (else only online/offline), and an overload effect. */
  canActivate: boolean; canOverheat: boolean;
  /** Marked /OFFLINE in the EFT: starts offline. */
  offline: boolean;
};
export interface FitLayout {
  /** Slots the hull has, plus what fitted T3 subsystems add. */
  slots: Record<SlotKind, number>;
  /**
   * Each rack in the order the EFT lists it: a module, or null where the EFT
   * has an "[Empty ... slot]" line. Shorter than slots when the rest is empty.
   */
  modules: Record<SlotKind, (Mod | null)[]>;
}

/**
 * The fit's slot layout, from its saved EFT so modules keep the order the
 * manager pasted (identical modules aren't bunched together). Cargo and drone
 * lines ("xN") never take a slot.
 */
export async function fitLayout(shipTypeId: number, eftText: string): Promise<FitLayout | null> {
  let parsed;
  try { parsed = parseEft(eftText); } catch { return null; }
  const fittedLines = parsed.lines.filter((l) => !l.stacked);
  const names = fittedLines.flatMap((l) => { const sp = splitCharge(l.name); return sp ? [l.name, sp[0]] : [l.name]; });
  const hits = await lookupNames(names);
  const typeOf = (l: { name: string }): TypeHit | undefined => {
    const whole = hits.get(l.name.toLowerCase());
    if (whole) return whole;
    const sp = splitCharge(l.name);
    return sp ? hits.get(sp[0].toLowerCase()) : undefined;
  };
  const ids = [shipTypeId, ...fittedLines.flatMap((l) => { const h = typeOf(l); return h ? [h.id] : []; })];
  const [{ rows: slotRows }, { rows: countRows }, { rows: actRows }] = await Promise.all([
    db.query<{ type_id: number; slot: SlotKind }>(`SELECT type_id, slot FROM sde_type_slots WHERE type_id = ANY($1::int[])`, [ids]),
    db.query<{ type_id: number; high: number; mid: number; low: number; rig: number }>(
      `SELECT type_id, high, mid, low, rig FROM sde_slot_counts WHERE type_id = ANY($1::int[])`, [ids]),
    // Effect 16 ("online") is filed as an active effect but every module has it.
    db.query<{ type_id: number; act: boolean; heat: boolean }>(
      `SELECT d.type_id, bool_or(e.category IN (1, 2) AND e.id <> 16) AS act, bool_or(e.category = 5) AS heat
         FROM sde_type_dogma d CROSS JOIN LATERAL unnest(d.effects) AS x(eid) JOIN sde_dogma_effects e ON e.id = x.eid
        WHERE d.type_id = ANY($1::int[]) GROUP BY d.type_id`, [ids]),
  ]);
  const acts = new Map(actRows.map((r) => [r.type_id, r]));
  const counts = new Map(countRows.map((r) => [r.type_id, r]));
  const hull = counts.get(shipTypeId);
  if (!hull) return null;
  const slotOf = new Map(slotRows.map((r) => [r.type_id, r.slot]));

  // Modules and empty-slot markers together, in line order.
  const entries: { lineNo: number; kind: SlotKind; mod: Mod | null }[] = parsed.empties.map((e) => ({ ...e, mod: null }));
  for (const l of fittedLines) {
    const h = typeOf(l);
    const kind = h && slotOf.get(h.id);
    const a = h && acts.get(h.id);
    if (h && kind) {
      for (let k = 0; k < Math.min(l.qty, 20); k++) {
        entries.push({ lineNo: l.lineNo, kind, mod: { typeId: h.id, name: h.name, key: `${l.lineNo}.${k}`, canActivate: !!a?.act, canOverheat: !!a?.heat, offline: l.offline } });
      }
    }
  }
  entries.sort((a, b) => a.lineNo - b.lineNo);

  const modules: FitLayout['modules'] = { high: [], mid: [], low: [], rig: [], subsystem: [] };
  const slots = { high: hull.high, mid: hull.mid, low: hull.low, rig: hull.rig, subsystem: 0 };
  for (const e of entries) {
    modules[e.kind].push(e.mod);
    const add = e.kind === 'subsystem' && e.mod ? counts.get(e.mod.typeId) : undefined;
    if (add) { slots.high += add.high; slots.mid += add.mid; slots.low += add.low; }
  }
  // Never fewer slots than lines (a fit pasted for an older hull layout).
  for (const k of Object.keys(slots) as SlotKind[]) slots[k] = Math.max(slots[k], modules[k].length);
  return { slots, modules };
}

/** Optional items, resolved on read so SDE renames reach them. Saved text that no longer reads gives none. */
export async function optionalItems(shipName: string | null, text: string): Promise<FitItem[]> {
  if (!shipName || !text.trim()) return [];
  try {
    return (await resolveOptional(shipName, text)).items;
  } catch (err) {
    if (err instanceof FitError || err instanceof EftError) return [];
    throw err;
  }
}

export async function getFitDetail(fitId: number): Promise<FitDetail | null> {
  const { rows } = await db.query<{
    id: number; doctrine_id: number; name: string; ship_type_id: number; ship_name: string | null;
    eft_text: string; items: FitItem[]; role: string | null; updated_at: string; optional_eft: string;
  }>(
    `SELECT f.id, f.doctrine_id, f.name, f.ship_type_id, t.name AS ship_name, f.eft_text, f.items, f.role, f.updated_at, f.optional_eft
       FROM fits f LEFT JOIN sde_types t ON t.id = f.ship_type_id WHERE f.id = $1`, [fitId]);
  const f = rows[0];
  if (!f) return null;
  const { rows: skills } = await db.query<LevelRow & { name: string; group: string }>(
    `SELECT l.skill_type_id AS "skillId", COALESCE(t.name, '#' || l.skill_type_id) AS name,
            COALESCE(g.name, '') AS "group",
            l.required_level AS required, l.min_level AS min, l.recommended_level AS recommended
       FROM fit_skill_levels l LEFT JOIN sde_types t ON t.id = l.skill_type_id
       LEFT JOIN sde_groups g ON g.id = t.group_id
      WHERE l.fit_id = $1 ORDER BY "group", name`, [fitId]);
  return {
    id: f.id, doctrineId: f.doctrine_id, name: f.name,
    ship: { typeId: f.ship_type_id, name: f.ship_name ?? `#${f.ship_type_id}` },
    eft: f.eft_text, items: f.items, role: f.role, layout: await fitLayout(f.ship_type_id, f.eft_text), skills, updatedAt: f.updated_at,
    optional: { eft: f.optional_eft, items: await optionalItems(f.ship_name, f.optional_eft) },
  };
}

/**
 * Re-computes required levels for every stored fit from its saved items,
 * keeping manager-set levels (mergeSkillLevels). Run after an SDE import, so
 * a CCP change to an item's requirements reaches existing fits. One short
 * transaction per fit. Returns how many fits changed.
 */
export async function recomputeAllFits(): Promise<number> {
  const { rows } = await db.query<{ id: number; name: string; ship_type_id: number; items: FitItem[]; eft_text: string; doctrine_id: number; org_kind: string; org_id: string }>(
    `SELECT f.id, f.name, f.ship_type_id, f.items, f.eft_text, d.id AS doctrine_id, d.org_kind, d.org_id
       FROM fits f JOIN doctrines d ON d.id = f.doctrine_id ORDER BY f.id`);
  let changed = 0;
  for (const f of rows) {
    // Re-read the saved EFT, not the stored flags: which items count can
    // change between releases (implants added, cargo spares dropped) and
    // old fits must follow. A fit whose ship left the SDE keeps its levels.
    let resolved: Awaited<ReturnType<typeof resolveEft>>;
    try {
      resolved = await resolveEft(f.eft_text);
    } catch (err) {
      if (err instanceof FitError || err instanceof EftError) continue;
      throw err;
    }
    const items = resolved.items;
    // resolveEft already walked the ship's and counted items' requirements.
    const computed = new Map(resolved.skills.map((x) => [x.skillId, x.level]));
    const did = await withTx(async (tx) => {
      await tx.query(`SELECT 1 FROM fits WHERE id = $1 FOR UPDATE`, [f.id]);
      const old = await readLevels(tx, f.id);
      const next = mergeSkillLevels(old, computed);
      const key = (r: LevelRow[]) => JSON.stringify([...r].sort((a, b) => a.skillId - b.skillId).map((x) => [x.skillId, x.required, x.min, x.recommended]));
      // Field by field: jsonb reorders object keys, so whole-JSON compares never match.
      const itemKey = (xs: FitItem[]) => JSON.stringify(xs.map((i) => [i.typeId, i.qty, i.fitted ?? null, i.countsForSkills, i.categoryId, i.name]));
      const flagsChanged = itemKey(items) !== itemKey(f.items);
      if (key(old) === key(next) && !flagsChanged) return false;
      if (flagsChanged) await tx.query(`UPDATE fits SET items = $2 WHERE id = $1`, [f.id, JSON.stringify(items)]);
      await writeLevels(tx, f.id, next);
      const changes = levelChanges(old, next);
      if (changes.length > 0) {
        await recordHistory(tx, {
          orgKind: f.org_kind, orgId: Number(f.org_id), doctrineId: f.doctrine_id, fitId: f.id, userId: null,
          action: 'fit.recompute', detail: { fit: f.name, changes },
        });
      }
      return true;
    });
    if (did) changed++;
  }
  return changed;
}

// ---- History -----------------------------------------------------------------

export type HistoryAction =
  | 'doctrine.create' | 'doctrine.update' | 'doctrine.delete'
  | 'fit.create' | 'fit.update' | 'fit.delete' | 'fit.levels' | 'fit.recompute';

export interface LevelChange {
  skillId: number;
  before: { min: number; recommended: number | null } | null;
  after: { min: number; recommended: number | null } | null;
}

/** Skills whose min or recommended level differs between two snapshots. */
export function levelChanges(before: LevelRow[], after: LevelRow[]): LevelChange[] {
  const b = new Map(before.map((r) => [r.skillId, r]));
  const a = new Map(after.map((r) => [r.skillId, r]));
  const out: LevelChange[] = [];
  for (const id of new Set([...b.keys(), ...a.keys()])) {
    const x = b.get(id), y = a.get(id);
    if (x && y && x.min === y.min && x.recommended === y.recommended) continue;
    out.push({
      skillId: id,
      before: x ? { min: x.min, recommended: x.recommended } : null,
      after: y ? { min: y.min, recommended: y.recommended } : null,
    });
  }
  return out.sort((p, q) => p.skillId - q.skillId);
}

export async function recordHistory(
  q: PoolClient | typeof db,
  e: { orgKind: string; orgId: number; doctrineId: number; fitId?: number | null; userId: number | null; action: HistoryAction; detail?: object },
): Promise<void> {
  await q.query(
    `INSERT INTO doctrine_history (org_kind, org_id, doctrine_id, fit_id, user_id, action, detail)
     VALUES ($1, $2, $3, $4, $5, $6, $7)`,
    [e.orgKind, e.orgId, e.doctrineId, e.fitId ?? null, e.userId, e.action, JSON.stringify(e.detail ?? {})],
  );
}
