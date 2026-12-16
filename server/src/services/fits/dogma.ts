// A small dogma engine: applies CCP's modifier data (skills, hull bonuses,
// modules, rigs, charges, implants) to item attributes, the way the game
// does, so the fit page can show fitting stats. Pure: the caller loads the
// SDE rows (stats.ts). Not covered: effects CCP doesn't describe as data
// except propulsion modules (hand-coded below), anything targeting another
// ship (they're read off the module, not applied), and heat damage.

import { CATEGORY, REQUIRED_SKILL_ATTRS as SDE_REQUIRED_SKILL_ATTRS } from '../sde/parse.js';

export interface AttrMeta { defaultValue: number; stackable: boolean; highIsGood: boolean }
export interface Modifier {
  func: string;
  domain: string | null;
  modifiedAttributeID: number;
  modifyingAttributeID: number;
  operation: number;
  groupID?: number;
  skillTypeID?: number;
}
export interface Effect {
  id: number;
  name: string;
  category: number;
  durationAttr: number | null;
  dischargeAttr: number | null;
  rangeAttr?: number | null;
  falloffAttr?: number | null;
  modifiers: Modifier[];
}
/** A fleet boost buff (sde_dbuffs). */
export interface Buff {
  id: number;
  aggregate: 'max' | 'min';
  operation: number;
  item: number[];
  location: number[];
  locationGroup: { attr: number; groupId: number }[];
  locationSkill: { attr: number; skillId: number }[];
}

export interface TypeData { typeId: number; groupId: number; categoryId: number; attrs: Record<number, number>; effects: number[] }
export interface DogmaData {
  attrs: Map<number, AttrMeta>;
  effects: Map<number, Effect>;
  types: Map<number, TypeData>;
}

export type ItemKind = 'char' | 'ship' | 'module' | 'charge' | 'skill' | 'drone' | 'implant';

export interface Item {
  key: number;
  kind: ItemKind;
  type: TypeData;
  /** module <-> its charge ("otherID" in dogma). */
  other: Item | null;
  /** Modules: online (passive and online effects) and active (active effects). */
  online: boolean;
  active: boolean;
  /** Overheated: its overload effects apply too. */
  overheated: boolean;
  /** Fixed attribute values, e.g. a skill's level. */
  fixed: Map<number, number>;
}

// Effect categories.
const CAT_PASSIVE = 0;
const CAT_ACTIVE = 1;
const CAT_ONLINE = 4;
const CAT_OVERLOAD = 5;
const SKILL_EFFECT = 132; // skillPoints bookkeeping, not a bonus
export const EFFECT_MWD = 6730;
export const EFFECT_AB = 6731;

export const A = {
  mass: 4, hp: 9, powerOutput: 11, speedFactor: 20, power: 30, maxVelocity: 37, cpuOutput: 48, cpu: 50,
  speed: 51, rechargeRate: 55, damageMultiplier: 64, agility: 70, duration: 73, maxTargetRange: 76,
  skillLevel: 280, maxLockedTargets: 192, missileDamageMultiplier: 212, emDamage: 114, explosiveDamage: 116,
  kineticDamage: 117, thermalDamage: 118, shieldCapacity: 263, armorHP: 265, capacitorCapacity: 482,
  shieldRechargeRate: 479, signatureRadius: 552, signatureRadiusBonus: 554, scanResolution: 564,
  speedBoostFactor: 567, massAddition: 796, warpSpeedMultiplier: 600, baseWarpSpeed: 1281,
  droneBandwidth: 1271, droneBandwidthUsed: 1272, droneCapacity: 283, maxActiveDrones: 352,
  upgradeCapacity: 1132, upgradeCost: 1153, turretSlotsLeft: 102, launcherSlotsLeft: 101,
  shieldBonus: 68, armorDamageAmount: 84, structureDamageAmount: 83,
} as const;

const REQUIRED_SKILL_ATTRS = SDE_REQUIRED_SKILL_ATTRS.map(([skill]) => skill);

// Items from these categories are never stacking penalized (ship, charge,
// skill, implant, subsystem), nor is the character.
// Ship, charge, skill, implant, subsystem: their bonuses aren't stacking-penalized.
const UNPENALIZED_CATEGORIES = new Set<number>([CATEGORY.ship, CATEGORY.charge, CATEGORY.skill, CATEGORY.implant, CATEGORY.subsystem]);
const PENALTY_OPS = new Set([0, 1, 4, 5, 6]);
const OP_ORDER = [-1, 0, 1, 2, 3, 4, 5, 6, 7];

interface Applied {
  op: number;
  value: () => number;
  penalized: boolean;
}

export class Fit {
  readonly items: Item[] = [];
  readonly char: Item;
  readonly ship: Item;
  private mods = new Map<Item, Map<number, Applied[]>>();
  private memo = new Map<Item, Map<number, number>>();
  private busy = new Set<string>();
  private built = false;
  /** Items in each location, indexed once when evaluation starts (items are fixed from then on). */
  private byLocation: Record<'ship' | 'char', Item[]> = { ship: [], char: [] };
  private buffs: { buff: Buff; value: number }[] = [];

  constructor(private data: DogmaData, charType: TypeData, shipType: TypeData) {
    this.char = this.add('char', charType);
    this.ship = this.add('ship', shipType);
  }

  add(kind: ItemKind, type: TypeData, opts: { online?: boolean; active?: boolean; overheated?: boolean; fixed?: Map<number, number> } = {}): Item {
    if (this.built) throw new Error('fit already evaluated');
    const item: Item = {
      key: this.items.length, kind, type, other: null,
      online: opts.online ?? true, active: opts.active ?? true, overheated: opts.overheated ?? false, fixed: opts.fixed ?? new Map(),
    };
    this.items.push(item);
    return item;
  }

  /** A fleet boost on this ship: one per buff id, already combined. */
  addBuff(buff: Buff, value: number): void {
    if (this.built) throw new Error('fit already evaluated');
    this.buffs.push({ buff, value });
  }

  /** A charge loaded in a module. */
  load(module: Item, chargeType: TypeData): Item {
    const c = this.add('charge', chargeType);
    c.other = module;
    module.other = c;
    return c;
  }

  meta(attr: number): AttrMeta {
    return this.data.attrs.get(attr) ?? { defaultValue: 0, stackable: true, highIsGood: true };
  }

  requiresSkill(item: Item, skillId: number): boolean {
    return REQUIRED_SKILL_ATTRS.some((a) => item.type.attrs[a] === skillId);
  }

  private inLocation(item: Item, where: 'ship' | 'char'): boolean {
    if (where === 'ship') return item.kind === 'module' || item.kind === 'charge';
    return item.kind === 'module' || item.kind === 'charge' || item.kind === 'drone' || item.kind === 'implant';
  }

  private domainItem(src: Item, domain: string | null): Item | null {
    switch (domain) {
      case null: case 'itemID': return src;
      case 'shipID': return this.ship;
      case 'charID': return this.char;
      case 'otherID': return src.other;
      default: return null; // targetID, structureID: not this ship
    }
  }

  private locationOf(src: Item, domain: string | null): 'ship' | 'char' | null {
    if (domain === 'shipID') return 'ship';
    if (domain === 'charID') return 'char';
    if ((domain === 'itemID' || domain === null) && src.kind === 'ship') return 'ship';
    return null;
  }

  private targets(src: Item, m: Modifier): Item[] {
    switch (m.func) {
      case 'ItemModifier': {
        const t = this.domainItem(src, m.domain);
        return t ? [t] : [];
      }
      case 'LocationModifier': {
        const loc = this.locationOf(src, m.domain);
        return loc ? this.byLocation[loc] : [];
      }
      case 'LocationGroupModifier': {
        const loc = this.locationOf(src, m.domain);
        return loc ? this.byLocation[loc].filter((i) => i.type.groupId === m.groupID) : [];
      }
      case 'LocationRequiredSkillModifier': {
        const loc = this.locationOf(src, m.domain);
        const skill = m.skillTypeID === -1 ? src.type.typeId : m.skillTypeID;
        return loc && skill ? this.byLocation[loc].filter((i) => this.requiresSkill(i, skill)) : [];
      }
      case 'OwnerRequiredSkillModifier': {
        const skill = m.skillTypeID === -1 ? src.type.typeId : m.skillTypeID;
        return skill ? this.byLocation.char.filter((i) => this.requiresSkill(i, skill)) : [];
      }
      default: return [];
    }
  }

  private effectApplies(item: Item, e: Effect): boolean {
    if (e.id === SKILL_EFFECT) return false;
    if (item.kind === 'module') {
      if (!item.online) return false;
      return e.category === CAT_PASSIVE || e.category === CAT_ONLINE || (e.category === CAT_ACTIVE && item.active)
        || (e.category === CAT_OVERLOAD && item.active && item.overheated);
    }
    return e.category === CAT_PASSIVE;
  }

  private push(target: Item, attr: number, a: Applied): void {
    let byAttr = this.mods.get(target);
    if (!byAttr) this.mods.set(target, byAttr = new Map());
    const list = byAttr.get(attr);
    if (list) list.push(a); else byAttr.set(attr, [a]);
  }

  private build(): void {
    if (this.built) return;
    this.built = true;
    this.byLocation = { ship: this.items.filter((i) => this.inLocation(i, 'ship')), char: this.items.filter((i) => this.inLocation(i, 'char')) };
    for (const src of this.items) {
      const penalizedSource = src.kind !== 'char' && !UNPENALIZED_CATEGORIES.has(src.type.categoryId);
      for (const eid of src.type.effects) {
        const e = this.data.effects.get(eid);
        for (const m of e && this.effectApplies(src, e) ? e.modifiers : []) {
          if (!OP_ORDER.includes(m.operation)) continue;
          const penalized = penalizedSource && PENALTY_OPS.has(m.operation) && !this.meta(m.modifiedAttributeID).stackable;
          for (const t of this.targets(src, m)) {
            this.push(t, m.modifiedAttributeID, { op: m.operation, penalized, value: () => this.attr(src, m.modifyingAttributeID) });
          }
        }
        // Propulsion modules: CCP's data has no modifiers for these.
        if (src.kind === 'module' && src.active && src.online && (eid === EFFECT_MWD || eid === EFFECT_AB)) {
          this.push(this.ship, A.mass, { op: 2, penalized: false, value: () => this.attr(src, A.massAddition) });
          this.push(this.ship, A.maxVelocity, {
            op: 6, penalized: false,
            value: () => this.attr(src, A.speedFactor) * this.attr(src, A.speedBoostFactor) / Math.max(1, this.attr(this.ship, A.mass)),
          });
          if (eid === EFFECT_MWD) this.push(this.ship, A.signatureRadius, { op: 6, penalized: false, value: () => this.attr(src, A.signatureRadiusBonus) });
        }
      }
    }
    this.applyBuffs();
  }

  private applyBuffs(): void {
    for (const { buff, value } of this.buffs) {
      const push = (t: Item, attr: number) => this.push(t, attr, {
        op: buff.operation, value: () => value,
        penalized: PENALTY_OPS.has(buff.operation) && !this.meta(attr).stackable,
      });
      for (const a of buff.item) push(this.ship, a);
      const onShip = this.byLocation.ship;
      for (const a of buff.location) for (const t of onShip) push(t, a);
      for (const { attr, groupId } of buff.locationGroup) for (const t of onShip) if (t.type.groupId === groupId) push(t, attr);
      for (const { attr, skillId } of buff.locationSkill) for (const t of onShip) if (this.requiresSkill(t, skillId)) push(t, attr);
    }
  }

  /** An attribute's value after every modifier that reaches it. */
  attr(item: Item, attr: number): number {
    this.build();
    const fixed = item.fixed.get(attr);
    if (fixed !== undefined) return fixed;
    let memo = this.memo.get(item);
    const hit = memo?.get(attr);
    if (hit !== undefined) return hit;
    const base = item.type.attrs[attr] ?? this.meta(attr).defaultValue;
    const key = `${item.key}:${attr}`;
    if (this.busy.has(key)) return base; // a modifier loop in the data: stop at the base value
    this.busy.add(key);
    let v = base;
    try {
      const list = this.mods.get(item)?.get(attr) ?? [];
      for (const op of OP_ORDER) {
        const ofOp = list.filter((a) => a.op === op);
        if (ofOp.length === 0) continue;
        v = apply(v, op, ofOp.filter((a) => !a.penalized).map((a) => a.value()), ofOp.filter((a) => a.penalized).map((a) => a.value()));
      }
    } finally {
      this.busy.delete(key);
    }
    if (!Number.isFinite(v)) v = base;
    if (!memo) this.memo.set(item, memo = new Map());
    memo.set(attr, v);
    return v;
  }

  effectsOf(item: Item): Effect[] {
    return item.type.effects.flatMap((id) => { const e = this.data.effects.get(id); return e ? [e] : []; });
  }
}

/** The multiplier an operation's value stands for. */
function multiplier(op: number, x: number): number {
  if (op === 1 || op === 5) return x === 0 ? 1 : 1 / x;
  if (op === 6) return 1 + x / 100;
  return x;
}

// Stacking penalty: the n-th strongest (from 0) counts for exp(-(n/2.67)^2).
// Bonuses and penalties are ranked separately.
export function penalized(mults: number[]): number {
  const up = mults.filter((m) => m > 1).sort((a, b) => b - a);
  const down = mults.filter((m) => m < 1).sort((a, b) => a - b);
  let r = 1;
  for (const list of [up, down]) {
    list.forEach((m, i) => { r *= 1 + (m - 1) * Math.exp(-((i / 2.67) ** 2)); });
  }
  return r;
}

function apply(v: number, op: number, plain: number[], pen: number[]): number {
  switch (op) {
    case -1: case 7: {
      const all = [...plain, ...pen];
      return all.length ? all[all.length - 1] : v;
    }
    case 2: return v + [...plain, ...pen].reduce((s, x) => s + x, 0);
    case 3: return v - [...plain, ...pen].reduce((s, x) => s + x, 0);
    default: {
      let r = v;
      for (const x of plain) r *= multiplier(op, x);
      if (pen.length) r *= penalized(pen.map((x) => multiplier(op, x)));
      return r;
    }
  }
}
