import type { FitItem } from './resolve.js';
import type { FitLayout, SlotKind } from './layout.js';
import { CATEGORY } from '../sde/parse.js';

/** A fitting as ESI's POST /characters/{id}/fittings/ takes it. */
export interface EsiFitting {
  name: string;
  description: string;
  ship_type_id: number;
  items: { type_id: number; flag: string; quantity: number }[];
}

// ESI's location flags for each rack, and how many slots each can number.
const RACK: Record<SlotKind, { flag: string; max: number }> = {
  high: { flag: 'HiSlot', max: 8 }, mid: { flag: 'MedSlot', max: 8 }, low: { flag: 'LoSlot', max: 8 },
  rig: { flag: 'RigSlot', max: 3 }, subsystem: { flag: 'SubSystemSlot', max: 4 },
};
export const MAX_FITTING_NAME = 50;
export const MAX_FITTING_DESCRIPTION = 500;

/**
 * A saved fit as an in-game fitting: each module in its slot in the pasted
 * order (an "[Empty slot]" line keeps its place), drones and fighters in their
 * bays, and charges, implants, boosters and spare modules in cargo. With
 * `optional`, the optional items go in too (drones and fighters to their bays,
 * the rest to cargo).
 */
/**
 * A fit's name with its version, "Fleet Rifter v3", as copies and saved
 * fittings carry it. Kept within EVE's 50 characters by shortening the name,
 * never the version.
 */
export function versionedName(name: string, version: number, max = MAX_FITTING_NAME): string {
  const tag = ` v${version}`;
  return `${name.trim().slice(0, Math.max(1, max - tag.length)).trimEnd()}${tag}`;
}

export function toEsiFitting(fit: { name: string; shipTypeId: number; layout: FitLayout | null; items: FitItem[] },
  doctrineName: string, optional: FitItem[] = []): EsiFitting {
  const out = new Map<string, { type_id: number; flag: string; quantity: number }>();
  const add = (typeId: number, flag: string, qty: number) => {
    if (qty <= 0) return;
    const key = `${flag}:${typeId}`;
    const cur = out.get(key);
    if (cur) cur.quantity += qty; else out.set(key, { type_id: typeId, flag, quantity: qty });
  };
  const inSlots = new Map<number, number>();
  for (const [kind, mods] of Object.entries(fit.layout?.modules ?? {}) as [SlotKind, ({ typeId: number } | null)[]][]) {
    mods.forEach((m, i) => {
      if (!m || i >= RACK[kind].max) return;
      add(m.typeId, `${RACK[kind].flag}${i}`, 1);
      inSlots.set(m.typeId, (inSlots.get(m.typeId) ?? 0) + 1);
    });
  }
  const place = (i: FitItem, spare: number) => {
    if (i.categoryId === CATEGORY.drone) add(i.typeId, 'DroneBay', i.qty);
    else if (i.categoryId === CATEGORY.fighter) add(i.typeId, 'FighterBay', i.qty);
    else add(i.typeId, 'Cargo', spare);
  };
  // Modules beyond those in slots (refit spares, or no slot data) are cargo.
  for (const i of fit.items) place(i, i.qty - (inSlots.get(i.typeId) ?? 0));
  for (const i of optional) place(i, i.qty);
  return {
    name: fit.name.trim().slice(0, MAX_FITTING_NAME) || 'canIfly',
    description: `canIfly: ${doctrineName}`.slice(0, MAX_FITTING_DESCRIPTION),
    ship_type_id: fit.shipTypeId,
    items: [...out.values()],
  };
}
