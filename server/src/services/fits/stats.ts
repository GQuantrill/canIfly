// Fitting stats for a saved fit: loads the dogma the engine needs (cached per
// SDE import), builds the fit from its saved EFT and the pilot's skills, and
// reads the numbers the fitting window shows.
import { db } from '../../db.js';
import { parseEft } from './eft.js';
import { lookupNames, splitCharge, type TypeHit } from './resolve.js';
import { A, EFFECT_AB, EFFECT_MWD, Fit, type AttrMeta, type DogmaData, type Effect, type Item, type Modifier, type TypeData } from './dogma.js';

const CHARACTER_TYPE_ID = 1373;
const SKILL_CATEGORY = 16;
const BOOSTER_GROUP = 303;
const MAX_STACK = 20;

// ---- Static dogma, cached until the next SDE import -------------------------

interface Static { attrs: Map<number, AttrMeta>; effects: Map<number, Effect>; char: TypeData | null; skills: Map<number, TypeData> }
let cached: Promise<Static> | null = null;

export function clearDogmaCache(): void { cached = null; }

interface TypeRow { type_id: number; group_id: number; category_id: number; attrs: Record<string, number>; effects: number[] }

function typeData(r: TypeRow): TypeData {
  const attrs: Record<number, number> = {};
  for (const [k, v] of Object.entries(r.attrs)) attrs[Number(k)] = v;
  return { typeId: r.type_id, groupId: r.group_id, categoryId: r.category_id, attrs, effects: r.effects };
}

const TYPE_SQL = `SELECT d.type_id, t.group_id, g.category_id, d.attrs, d.effects
  FROM sde_type_dogma d JOIN sde_types t ON t.id = d.type_id JOIN sde_groups g ON g.id = t.group_id`;

async function loadStatic(): Promise<Static> {
  const [a, e, c, s] = await Promise.all([
    db.query<{ id: number; default_value: number; stackable: boolean; high_is_good: boolean }>(
      `SELECT id, default_value, stackable, high_is_good FROM sde_dogma_attributes`),
    db.query<{ id: number; name: string; category: number; duration_attr: number | null; discharge_attr: number | null;
      range_attr: number | null; falloff_attr: number | null; modifiers: Modifier[] }>(
      `SELECT id, name, category, duration_attr, discharge_attr, range_attr, falloff_attr, modifiers FROM sde_dogma_effects`),
    db.query<TypeRow>(`${TYPE_SQL} WHERE d.type_id = $1`, [CHARACTER_TYPE_ID]),
    db.query<TypeRow>(`${TYPE_SQL} WHERE g.category_id = $1`, [SKILL_CATEGORY]),
  ]);
  return {
    attrs: new Map(a.rows.map((r) => [r.id, { defaultValue: r.default_value, stackable: r.stackable, highIsGood: r.high_is_good }])),
    effects: new Map(e.rows.map((r) => [r.id, {
      id: r.id, name: r.name, category: r.category, durationAttr: r.duration_attr, dischargeAttr: r.discharge_attr,
      rangeAttr: r.range_attr, falloffAttr: r.falloff_attr, modifiers: r.modifiers,
    }])),
    char: c.rows[0] ? typeData(c.rows[0]) : null,
    skills: new Map(s.rows.map((r) => [r.type_id, typeData(r)])),
  };
}

function getStatic(): Promise<Static> {
  if (!cached) {
    cached = loadStatic();
    cached.catch(() => { cached = null; });
  }
  return cached;
}

// ---- What the fit holds -----------------------------------------------------

export interface FitContents {
  modules: { typeId: number; name: string; chargeTypeId: number | null; offline: boolean }[];
  drones: { typeId: number; qty: number }[];
  implants: number[];
}

/** Modules (with loaded charges), drone bay and implants from a saved EFT. */
export async function fitContents(eftText: string): Promise<FitContents | null> {
  let parsed;
  try { parsed = parseEft(eftText); } catch { return null; }
  const names = parsed.lines.flatMap((l) => { const sp = splitCharge(l.name); return sp ? [l.name, ...sp] : [l.name]; });
  const hits = await lookupNames(names);
  const hit = (n: string): TypeHit | undefined => hits.get(n.toLowerCase());
  const out: FitContents = { modules: [], drones: [], implants: [] };

  // A section of only drones/fighters is the drone bay (as in resolve.ts).
  const sections = new Map<number, TypeHit[]>();
  for (const l of parsed.lines) {
    const h = hit(l.name) ?? (splitCharge(l.name) ? hit(splitCharge(l.name)![0]) : undefined);
    if (h) sections.set(l.section, [...(sections.get(l.section) ?? []), h]);
  }
  const droneBay = (section: number) => (sections.get(section) ?? []).every((h) => h.categoryId === 18 || h.categoryId === 87);

  for (const l of parsed.lines) {
    let main = hit(l.name);
    let charge: TypeHit | undefined;
    if (!main) {
      const sp = splitCharge(l.name);
      if (sp) { main = hit(sp[0]); charge = hit(sp[1]); }
    }
    if (!main) continue;
    if (l.stacked) {
      if (main.categoryId === 18 && droneBay(l.section)) out.drones.push({ typeId: main.id, qty: Math.min(l.qty, 1000) });
      continue;
    }
    if (main.categoryId === 7 || main.categoryId === 32) {
      for (let k = 0; k < Math.min(l.qty, MAX_STACK); k++) {
        out.modules.push({ typeId: main.id, name: main.name, chargeTypeId: charge?.categoryId === 8 ? charge.id : null, offline: l.offline });
      }
    } else if (main.categoryId === 20) {
      out.implants.push(main.id);
    }
  }
  return out;
}

// ---- Stats ------------------------------------------------------------------

export interface Bar { used: number; total: number }
export interface Layer { hp: number; resists: [number, number, number, number] } // em, thermal, kinetic, explosive (0..1)
export interface FitStats {
  fitting: { cpu: Bar; power: Bar; calibration: Bar; turrets: Bar; launchers: Bar };
  capacitor: { capacity: number; rechargeSeconds: number; usePerSecond: number; stable: boolean; stablePercent: number | null; lastsSeconds: number | null };
  offense: { weaponDps: number; weaponDpsSustained: number; weaponVolley: number; droneDps: number };
  defense: { ehp: number; shield: Layer; armor: Layer; hull: Layer; shieldRechargePerSecond: number; repairPerSecond: { shield: number; armor: number; hull: number } };
  navigation: { maxVelocity: number; alignSeconds: number; warpSpeed: number; signatureRadius: number; mass: number };
  targeting: { maxRange: number; scanResolution: number; maxTargets: number; sensorStrength: number };
  drones: { bandwidth: Bar; bay: Bar; active: number };
  /** What the fit's modules do to a target, one row per module type. */
  targets: TargetRow[];
}

export type TargetKind = 'turret' | 'missile' | 'smartbomb' | 'web' | 'paint' | 'neut' | 'nos' | 'scram' | 'damp' | 'ecm'
  | 'remoteShield' | 'remoteArmor' | 'remoteCap' | 'disruptor' | 'other';
export interface TargetRow {
  typeId: number;
  name: string;
  count: number;
  kind: TargetKind;
  /** Strength per module: % for webs/painters/damps, GJ or HP per second, points for scrams and ECM; null if none shown. */
  value: number | null;
  /** Optimal range and falloff in metres (0 = none). */
  range: number;
  falloff: number;
}

// Effects on a target: which attribute is the strength and how to read it.
// 'perSecond' divides by the cycle time.
const TARGET_EFFECTS: Record<number, { kind: TargetKind; attr?: number; perSecond?: boolean; percent?: boolean }> = {
  6426: { kind: 'web', attr: 20, percent: true }, 586: { kind: 'web', attr: 20, percent: true },
  6425: { kind: 'paint', attr: 554, percent: true }, 1549: { kind: 'paint', attr: 554, percent: true },
  6187: { kind: 'neut', attr: 97, perSecond: true }, 6197: { kind: 'nos', attr: 90, perSecond: true },
  6186: { kind: 'remoteShield', attr: 68, perSecond: true }, 6188: { kind: 'remoteArmor', attr: 84, perSecond: true },
  6184: { kind: 'remoteCap', attr: 90, perSecond: true },
  6422: { kind: 'damp', attr: 309, percent: true }, 6470: { kind: 'ecm' },
};
const SCRAM_ATTR = 105;
const ECM_ATTRS = [238, 239, 240, 241];

const RES = {
  shield: [271, 274, 273, 272],
  armor: [267, 270, 269, 268],
  hull: [113, 110, 109, 111],
} as const;
const DAMAGE = [A.emDamage, A.thermalDamage, A.kineticDamage, A.explosiveDamage];
const E = { powerBooster: 48, targetAttack: 10, projectileFired: 34, useMissiles: 101, empWave: 38, turretFitted: 42, launcherFitted: 40,
  shieldBoost: [4, 4936], armorRepair: [27, 5275], hullRepair: [26] };

/**
 * The fit's stats with the given skill levels (skillId -> level). Null when
 * the SDE has no dogma for the hull (an import before format 5).
 */
export async function fitStats(shipTypeId: number, eftText: string, skillLevels: Map<number, number>): Promise<FitStats | null> {
  const st = await getStatic();
  if (!st.char) return null;
  const contents = await fitContents(eftText);
  if (!contents) return null;
  const ids = [shipTypeId, ...contents.modules.flatMap((m) => m.chargeTypeId ? [m.typeId, m.chargeTypeId] : [m.typeId]),
    ...contents.drones.map((d) => d.typeId), ...contents.implants];
  const { rows } = await db.query<TypeRow>(`${TYPE_SQL} WHERE d.type_id = ANY($1::int[])`, [[...new Set(ids)]]);
  const types = new Map(rows.map((r) => [r.type_id, typeData(r)]));
  const shipType = types.get(shipTypeId);
  if (!shipType) return null;

  const data: DogmaData = { attrs: st.attrs, effects: st.effects, types };
  const fit = new Fit(data, st.char, shipType);
  for (const [skillId, level] of skillLevels) {
    const t = st.skills.get(skillId);
    if (t && level > 0) fit.add('skill', t, { fixed: new Map([[A.skillLevel, level]]) });
  }
  for (const id of contents.implants) {
    const t = types.get(id);
    if (t && t.groupId !== BOOSTER_GROUP) fit.add('implant', t);
  }
  // One propulsion module active at a time, as in game.
  let propActive = false;
  const modules: Item[] = [];
  for (const m of contents.modules) {
    const t = types.get(m.typeId);
    if (!t) continue;
    const isProp = t.effects.includes(EFFECT_MWD) || t.effects.includes(EFFECT_AB);
    const active = !m.offline && (!isProp || !propActive);
    if (isProp && active) propActive = true;
    const item = fit.add('module', t, { online: !m.offline, active });
    const ct = m.chargeTypeId ? types.get(m.chargeTypeId) : undefined;
    if (ct) fit.load(item, ct);
    modules.push(item);
  }
  const drones = contents.drones.flatMap((d) => { const t = types.get(d.typeId); return t ? [{ item: fit.add('drone', t), qty: d.qty }] : []; });

  const ship = fit.ship;
  const at = (i: Item, a: number) => fit.attr(i, a);
  const has = (i: Item, ids: number[]) => i.type.effects.some((e) => ids.includes(e));
  const online = modules.filter((m) => m.online);
  const sum = (list: Item[], a: number) => list.reduce((s, m) => s + at(m, a), 0);

  // Fitting.
  const rigs = modules.filter((m) => has(m, [2663]));
  const fitting = {
    cpu: { used: sum(online, A.cpu), total: at(ship, A.cpuOutput) },
    power: { used: sum(online, A.power), total: at(ship, A.powerOutput) },
    calibration: { used: sum(rigs, A.upgradeCost), total: at(ship, A.upgradeCapacity) },
    turrets: { used: modules.filter((m) => has(m, [E.turretFitted])).length, total: at(ship, A.turretSlotsLeft) },
    launchers: { used: modules.filter((m) => has(m, [E.launcherFitted])).length, total: at(ship, A.launcherSlotsLeft) },
  };

  /** Per second over a whole clip and its reload (without a charge: per cycle). */
  function sustained(m: Item, perCycle: number, cycleMs: number): number {
    if (cycleMs <= 0) return 0;
    const shots = m.other ? Math.floor(at(m, 38) / Math.max(1e-9, at(m.other, 161)) + 1e-9) : 0;
    const reload = at(m, 1795);
    if (shots <= 0 || shots > 10_000) return perCycle / (cycleMs / 1000);
    return perCycle * shots / ((shots * cycleMs + reload) / 1000);
  }

  // Capacitor: what active modules draw per second against the peak recharge.
  const capacity = at(ship, A.capacitorCapacity);
  const rechargeSeconds = at(ship, A.rechargeRate) / 1000;
  let usePerSecond = 0;
  for (const m of modules) {
    if (!m.active) continue;
    const e = fit.effectsOf(m).find((x) => (x.category === 1 || x.category === 2) && x.dischargeAttr && x.durationAttr);
    if (!e) continue;
    const need = at(m, e.dischargeAttr!);
    const cycle = at(m, e.durationAttr!) / 1000;
    if (need > 0 && cycle > 0) usePerSecond += need / cycle;
  }
  // Cap boosters: a charge per cycle, with the reload after each clip.
  for (const m of modules) {
    if (!m.active || !m.other || !has(m, [E.powerBooster])) continue;
    const per = sustained(m, at(m.other, 67), at(m, A.duration));
    usePerSecond -= per;
  }
  usePerSecond = Math.max(0, usePerSecond);
  const capacitor = { capacity, rechargeSeconds, usePerSecond, ...capacitorStability(capacity, rechargeSeconds, usePerSecond) };

  // Offense.
  let weaponDps = 0;
  let weaponVolley = 0;
  let weaponDpsSustained = 0;
  const missileMult = at(fit.char, A.missileDamageMultiplier);
  for (const m of modules.filter((x) => x.active)) {
    let volley = 0;
    let cycle = 0;
    if (has(m, [E.targetAttack, E.projectileFired]) && m.other) {
      volley = DAMAGE.reduce((s, a) => s + at(m.other!, a), 0) * at(m, A.damageMultiplier);
      cycle = at(m, A.speed);
    } else if (has(m, [E.useMissiles]) && m.other) {
      volley = DAMAGE.reduce((s, a) => s + at(m.other!, a), 0) * missileMult;
      cycle = at(m, A.speed);
    } else if (has(m, [E.empWave])) {
      volley = DAMAGE.reduce((s, a) => s + at(m, a), 0);
      cycle = at(m, A.duration);
    }
    if (volley > 0 && cycle > 0) {
      weaponVolley += volley;
      weaponDps += volley / (cycle / 1000);
      weaponDpsSustained += has(m, [E.empWave]) ? volley / (cycle / 1000) : sustained(m, volley, cycle);
    }
  }

  // Drones: the strongest that fit the bandwidth and the pilot's drone count.
  const maxActive = Math.max(0, Math.floor(at(fit.char, A.maxActiveDrones)));
  const bandwidthTotal = at(ship, A.droneBandwidth);
  const droneDpsEach = drones.map(({ item, qty }) => {
    const cycle = at(item, A.speed) / 1000;
    const dps = cycle > 0 ? DAMAGE.reduce((s, a) => s + at(item, a), 0) * at(item, A.damageMultiplier) / cycle : 0;
    return { item, qty, dps, bw: at(item, A.droneBandwidthUsed) };
  }).sort((a, b) => b.dps - a.dps);
  let droneDps = 0, bwUsed = 0, active = 0;
  for (const d of droneDpsEach) {
    for (let k = 0; k < d.qty && active < maxActive && bwUsed + d.bw <= bandwidthTotal; k++) {
      active++; bwUsed += d.bw; droneDps += d.dps;
    }
  }
  const bayUsed = drones.reduce((s, d) => s + at(d.item, 161) * d.qty, 0);

  // Defense.
  const layer = (hpAttr: number, res: readonly number[]): Layer => ({
    hp: at(ship, hpAttr), resists: res.map((a) => 1 - at(ship, a)) as Layer['resists'],
  });
  const shield = layer(A.shieldCapacity, RES.shield);
  const armor = layer(A.armorHP, RES.armor);
  const hull = layer(A.hp, RES.hull);
  const ehpOf = (l: Layer) => { const avg = 1 - l.resists.reduce((s, r) => s + r, 0) / 4; return avg > 0 ? l.hp / avg : l.hp; };
  const repair = (effectIds: number[], amountAttr: number) => modules.filter((m) => m.active && has(m, effectIds))
    .reduce((s, m) => { const c = at(m, A.duration) / 1000; return c > 0 ? s + at(m, amountAttr) / c : s; }, 0);
  const shieldRecharge = at(ship, A.shieldRechargeRate) / 1000;

  const mass = at(ship, A.mass);
  const shipMaxTargets = at(ship, A.maxLockedTargets);
  const charMaxTargets = at(fit.char, A.maxLockedTargets);

  return {
    fitting,
    capacitor,
    offense: { weaponDps, weaponDpsSustained, weaponVolley, droneDps },
    defense: {
      ehp: ehpOf(shield) + ehpOf(armor) + ehpOf(hull), shield, armor, hull,
      shieldRechargePerSecond: shieldRecharge > 0 ? 2.5 * shield.hp / shieldRecharge : 0,
      repairPerSecond: {
        shield: repair(E.shieldBoost, A.shieldBonus),
        armor: repair(E.armorRepair, A.armorDamageAmount),
        hull: repair(E.hullRepair, A.structureDamageAmount),
      },
    },
    navigation: {
      maxVelocity: at(ship, A.maxVelocity),
      alignSeconds: -Math.log(0.25) * at(ship, A.agility) * mass / 1e6,
      warpSpeed: at(ship, A.warpSpeedMultiplier) * at(ship, A.baseWarpSpeed),
      signatureRadius: at(ship, A.signatureRadius),
      mass,
    },
    targeting: {
      maxRange: at(ship, A.maxTargetRange),
      scanResolution: at(ship, A.scanResolution),
      maxTargets: charMaxTargets > 0 ? Math.min(shipMaxTargets, charMaxTargets) : shipMaxTargets,
      sensorStrength: Math.max(...[208, 209, 210, 211].map((a) => at(ship, a))),
    },
    drones: { bandwidth: { used: bwUsed, total: bandwidthTotal }, bay: { used: bayUsed, total: at(ship, A.droneCapacity) }, active },
    targets: targetRows(fit, modules, contents.modules.filter((m) => types.has(m.typeId)).map((m) => m.name)),
  };
}

/**
 * Capacitor over time, from CCP's recharge curve: at fraction f of full the
 * cap regains 10 * C / T * (sqrt(f) - f) per second, at most 2.5 * C / T.
 * Stable: the level it settles at. Otherwise how long it lasts from full.
 */
export function capacitorStability(capacity: number, rechargeSeconds: number, use: number):
  { stable: boolean; stablePercent: number | null; lastsSeconds: number | null } {
  if (use <= 0) return { stable: true, stablePercent: 100, lastsSeconds: null };
  if (capacity <= 0 || rechargeSeconds <= 0) return { stable: false, stablePercent: null, lastsSeconds: 0 };
  const k = use * rechargeSeconds / (10 * capacity);
  if (k <= 0.25) {
    const s = (1 + Math.sqrt(1 - 4 * k)) / 2;
    return { stable: true, stablePercent: s * s * 100, lastsSeconds: null };
  }
  let c = capacity;
  let t = 0;
  while (c > 0 && t < 86_400) {
    const f = c / capacity;
    c += (10 * capacity / rechargeSeconds * (Math.sqrt(f) - f) - use) * 0.5;
    t += 0.5;
  }
  return { stable: false, stablePercent: null, lastsSeconds: t };
}

// ---- Modules the pilot can't use -------------------------------------------

/** Per type: the skills (all prerequisites) the pilot is below. */
export async function missingByType(typeIds: number[], levels: Map<number, number>):
  Promise<Map<number, { skillId: number; name: string; level: number; have: number }[]>> {
  const ids = [...new Set(typeIds)];
  const out = new Map<number, { skillId: number; name: string; level: number; have: number }[]>();
  if (ids.length === 0) return out;
  const { rows } = await db.query<{ type_id: number; skill_id: number; level: number; name: string }>(
    `WITH RECURSIVE req (type_id, skill_id, level) AS (
       SELECT type_id, skill_id, level FROM sde_type_skills WHERE type_id = ANY($1::int[])
       UNION
       SELECT r.type_id, s.skill_id, s.level FROM sde_type_skills s JOIN req r ON s.type_id = r.skill_id
     )
     SELECT r.type_id, r.skill_id, MAX(r.level)::int AS level, t.name
       FROM req r JOIN sde_types t ON t.id = r.skill_id
      GROUP BY r.type_id, r.skill_id, t.name
      ORDER BY t.name`,
    [ids],
  );
  for (const r of rows) {
    const have = levels.get(r.skill_id) ?? 0;
    if (have >= r.level) continue;
    const list = out.get(r.type_id) ?? [];
    list.push({ skillId: r.skill_id, name: r.name, level: r.level, have });
    out.set(r.type_id, list);
  }
  return out;
}

/** Every skill at V, for "all skills" stats. */
export async function allSkillsAtFive(): Promise<Map<number, number>> {
  const st = await getStatic();
  return new Map([...st.skills.keys()].map((id) => [id, 5]));
}

/** One row per module type that acts on a target: weapons with their ranges, e-war, remote reps. */
function targetRows(fit: Fit, modules: Item[], names: string[]): TargetRow[] {
  const rows = new Map<string, TargetRow>();
  const at = (i: Item, a: number) => fit.attr(i, a);
  modules.forEach((m, idx) => {
    if (!m.active) return;
    let row: Omit<TargetRow, 'count'> | null = null;
    const base = { typeId: m.type.typeId, name: names[idx] ?? `#${m.type.typeId}` };
    const effects = fit.effectsOf(m);
    if (m.type.effects.includes(E.useMissiles)) {
      // A missile flies velocity x flight time; no falloff.
      const range = m.other ? at(m.other, A.maxVelocity) * at(m.other, 281) / 1000 : 0;
      row = { ...base, kind: 'missile', value: null, range, falloff: 0 };
    } else if (m.type.effects.includes(E.empWave)) {
      row = { ...base, kind: 'smartbomb', value: null, range: at(m, 99), falloff: 0 }; // empFieldRange
    } else if (m.type.effects.some((e) => e === E.targetAttack || e === E.projectileFired)) {
      row = { ...base, kind: 'turret', value: null, range: at(m, 54), falloff: at(m, 158) };
    } else {
      for (const e of effects) {
        if (e.category !== 2 || !e.rangeAttr) continue;
        const known = TARGET_EFFECTS[e.id];
        const range = at(m, e.rangeAttr);
        const falloff = e.falloffAttr ? at(m, e.falloffAttr) : 0;
        if (known) {
          let value: number | null = null;
          if (known.kind === 'ecm') value = Math.max(...ECM_ATTRS.map((a) => at(m, a)));
          else if (known.attr) {
            const v = at(m, known.attr);
            const cycle = e.durationAttr ? at(m, e.durationAttr) / 1000 : 0;
            value = known.perSecond ? (cycle > 0 ? v / cycle : null) : known.percent ? Math.abs(v) : v;
          }
          row = { ...base, kind: known.kind, value, range, falloff };
        } else if (m.type.attrs[SCRAM_ATTR] !== undefined) {
          row = { ...base, kind: 'scram', value: at(m, SCRAM_ATTR), range, falloff: 0 };
        } else if (/disrupt/i.test(e.name)) {
          row = { ...base, kind: 'disruptor', value: null, range, falloff };
        } else {
          row = { ...base, kind: 'other', value: null, range, falloff };
        }
        break;
      }
    }
    if (!row) return;
    const key = `${row.typeId}:${m.other?.type.typeId ?? 0}`;
    const prev = rows.get(key);
    if (prev) prev.count++; else rows.set(key, { ...row, count: 1 });
  });
  return [...rows.values()];
}
