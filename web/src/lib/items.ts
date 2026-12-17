import type { FitItem, FitLayout } from '../api/types';

export const ITEM_GROUPS = ['high', 'mid', 'low', 'rig', 'subsystem', 'module', 'charge', 'drone', 'fighter', 'implant', 'cargo'] as const;
export type ItemGroup = typeof ITEM_GROUPS[number];

// SDE categories (as the server names them in sde/parse.ts).
const CAT = { module: 7, charge: 8, drone: 18, implant: 20, subsystem: 32, fighter: 87 } as const;

/**
 * A fit's items by kind, in fitting-window order: each slot rack (from the
 * layout), then charges, drones, fighters, implants and boosters, and cargo.
 * Modules carried beyond those fitted (refit spares) are cargo. A module the
 * layout has no slot for (no layout, or optional items) is under "module".
 * Empty groups are left out.
 */
export function groupItems(items: FitItem[], layout: FitLayout | null): [ItemGroup, FitItem[]][] {
  const slotOf = new Map<number, ItemGroup>();
  for (const [slot, mods] of Object.entries(layout?.modules ?? {})) {
    for (const m of mods) if (m) slotOf.set(m.typeId, slot as ItemGroup);
  }
  const by = new Map<ItemGroup, FitItem[]>();
  const put = (g: ItemGroup, item: FitItem) => { if (item.qty > 0) by.set(g, [...(by.get(g) ?? []), item]); };
  for (const i of items) {
    if (i.categoryId === CAT.module || i.categoryId === CAT.subsystem) {
      const fitted = Math.min(i.fitted ?? i.qty, i.qty);
      put(slotOf.get(i.typeId) ?? (i.categoryId === CAT.subsystem ? 'subsystem' : 'module'), { ...i, qty: fitted });
      put('cargo', { ...i, qty: i.qty - fitted });
    } else if (i.categoryId === CAT.charge) put('charge', i);
    else if (i.categoryId === CAT.drone) put('drone', i);
    else if (i.categoryId === CAT.fighter) put('fighter', i);
    else if (i.categoryId === CAT.implant) put('implant', i);
    else put('cargo', i);
  }
  return ITEM_GROUPS.flatMap((g) => (by.has(g) ? [[g, by.get(g)!] as [ItemGroup, FitItem[]]] : []));
}
