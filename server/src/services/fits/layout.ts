import { db } from '../../db.js';
import { moduleKeys, parseEft, type SlotKind } from './eft.js';
import { lookupNames, splitCharge, type TypeHit } from './resolve.js';

export type { SlotKind };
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
      for (const key of moduleKeys(l)) {
        entries.push({ lineNo: l.lineNo, kind, mod: { typeId: h.id, name: h.name, key, canActivate: !!a?.act, canOverheat: !!a?.heat, offline: l.offline } });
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
