import type { BoostChoice, FitLayout, ModuleState, RingModule, SlotKind } from '../api/types';

export const SLOT_ORDER: SlotKind[] = ['high', 'mid', 'low', 'rig', 'subsystem'];

export interface RingSlot {
  kind: SlotKind;
  /** The module in this slot, or null for an empty slot. */
  module: RingModule | null;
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

/** A module's state before anyone clicks it. */
export function defaultState(m: RingModule): ModuleState {
  if (m.offline) return 'offline';
  return m.canActivate ? 'active' : 'online';
}

/** Click order, like the fitting window: active, overheated, online, offline (passive modules: online, offline). */
export function allowedStates(m: RingModule): ModuleState[] {
  return m.canActivate
    ? (m.canOverheat ? ['active', 'overheated', 'online', 'offline'] : ['active', 'online', 'offline'])
    : ['online', 'offline'];
}

export function nextState(m: RingModule, s: ModuleState): ModuleState {
  const order = allowedStates(m);
  const i = order.indexOf(s);
  return order[(i + 1) % order.length];
}

const CODE: Record<ModuleState, string> = { active: 'a', overheated: 'h', online: 'o', offline: 'f' };
const STATE_OF = Object.fromEntries(Object.entries(CODE).map(([state, code]) => [code, state])) as Record<string, ModuleState>;

/** Module states as "key:code,..." (the stats query and the page address share it). */
const encodeStates = (states: Record<string, ModuleState>) => Object.entries(states).map(([k, v]) => `${k}:${CODE[v]}`).join(',');

/** The stats query for chosen module states and fleet boosts. */
export function statsQuery(states: Record<string, ModuleState>, boosts: BoostChoice): string {
  const p = new URLSearchParams();
  const s = encodeStates(states);
  if (s) p.set('states', s);
  if (boosts.charges.length) {
    p.set('boosts', boosts.charges.join(','));
    if (boosts.booster) p.set('booster', String(boosts.booster));
    if (boosts.mindlink) p.set('mindlink', '1');
  }
  const q = p.toString();
  return q ? `&${q}` : '';
}


/** Only states the fit's modules can be in (an edited or stale address can name others), minus defaults. */
export function validStates(layout: FitLayout | null, states: Record<string, ModuleState>): Record<string, ModuleState> {
  if (!layout) return {};
  const byKey = new Map(Object.values(layout.modules).flat().flatMap((m) => (m ? [[m.key, m] as const] : [])));
  return Object.fromEntries(Object.entries(states).filter(([k, v]) => {
    const m = byKey.get(k);
    return !!m && v !== defaultState(m) && allowedStates(m).includes(v);
  }));
}

/** Module states and boosts from the page address (?st=4.0:h&boosts=1,2&booster=3&mindlink=1); bad parts are dropped. */
export function readFitParams(p: URLSearchParams): { states: Record<string, ModuleState>; boosts: BoostChoice } {
  const states: Record<string, ModuleState> = {};
  for (const part of (p.get('st') ?? '').split(',').slice(0, 300)) {
    const [key, code] = part.split(':');
    if (key && /^\d{1,9}\.\d{1,9}$/.test(key) && code && STATE_OF[code]) states[key] = STATE_OF[code];
  }
  const charges = (p.get('boosts') ?? '').split(',').filter((x) => /^\d{1,9}$/.test(x)).map(Number).slice(0, 20);
  const booster = /^\d{1,9}$/.test(p.get('booster') ?? '') ? Number(p.get('booster')) : null;
  return { states, boosts: { charges, booster, mindlink: p.get('mindlink') === '1' } };
}

/** The page address parameters for module states and boosts (empty = defaults). */
export function writeFitParams(states: Record<string, ModuleState>, boosts: BoostChoice): URLSearchParams {
  const p = new URLSearchParams();
  const s = encodeStates(states);
  if (s) p.set('st', s);
  if (boosts.charges.length) p.set('boosts', boosts.charges.join(','));
  if (boosts.booster) p.set('booster', String(boosts.booster));
  if (boosts.mindlink) p.set('mindlink', '1');
  return p;
}
