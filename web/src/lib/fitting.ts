import type { FitLayout, SlotKind } from '../api/types';

export const SLOT_ORDER: SlotKind[] = ['high', 'mid', 'low', 'rig', 'subsystem'];

export interface RingSlot {
  kind: SlotKind;
  /** The module in this slot, or null for an empty slot. */
  module: { typeId: number; name: string } | null;
  /** Centre, as a percentage of the ring's box (0..100). */
  x: number;
  y: number;
}

/**
 * Slots placed clockwise around a ring like the in-game fitting window:
 * highs centred at the top, then mids, lows, rigs and subsystems, one empty
 * step between racks. Steps shrink when a fit has many slots so nothing
 * overlaps. Returns the slots and the step's arc length (for icon size).
 */
export function ringSlots(layout: FitLayout, radius = 42): { slots: RingSlot[]; spacing: number } {
  const racks = SLOT_ORDER.filter((k) => layout.slots[k] > 0);
  const total = racks.reduce((n, k) => n + layout.slots[k], 0) + racks.length;
  const step = total > 0 ? Math.min(16, 360 / total) : 16;
  let angle = -((layout.slots.high - 1) / 2) * step; // highs centred on 12 o'clock
  if (layout.slots.high === 0) angle = 0;
  const slots: RingSlot[] = [];
  for (const kind of racks) {
    for (let i = 0; i < layout.slots[kind]; i++) {
      const rad = (angle * Math.PI) / 180;
      slots.push({
        kind,
        module: layout.modules[kind][i] ?? null,
        x: 50 + radius * Math.sin(rad),
        y: 50 - radius * Math.cos(rad),
      });
      angle += step;
    }
    angle += step; // gap between racks
  }
  return { slots, spacing: (2 * Math.PI * radius * step) / 360 };
}
