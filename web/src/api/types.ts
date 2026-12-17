// Shapes of the server's /api/doctrines and /api/fits answers.

export type OrgKind = 'corp' | 'alliance';
export type FitStatus = 'can_fly' | 'min_only' | 'missing';

export interface OrgInfo { kind: OrgKind; id: number; name: string | null; canManage: boolean }

export interface FitSummary {
  id: number; name: string; role: string | null; shipTypeId: number; shipName: string;
  /** The ship's class (Heavy Assault Cruiser...), '' if unknown. Only in the doctrine list. */
  shipGroup?: string;
}

export interface DoctrineSummary {
  id: number;
  orgKind: OrgKind;
  orgId: number;
  name: string;
  description: string;
  /** Optional group above doctrines (Shield, Armor...), null if none. */
  category: string | null;
  fits: FitSummary[];
}

export interface FitItem { typeId: number; name: string; categoryId: number; qty: number; fitted?: number; countsForSkills: boolean }

export type SlotKind = 'high' | 'mid' | 'low' | 'rig' | 'subsystem';

export interface FitLayout {
  /** Slots the hull has (plus what T3 subsystems add). */
  slots: Record<SlotKind, number>;
  /** Each rack in the order the EFT lists it; null = an empty slot listed there. */
  modules: Record<SlotKind, (RingModule | null)[]>;
}
export interface RingModule {
  typeId: number;
  name: string;
  /** "<EFT line>.<copy>": names the module when asking for stats with module states. */
  key: string;
  canActivate: boolean;
  canOverheat: boolean;
  /** Marked /OFFLINE in the EFT. */
  offline: boolean;
}

export interface SkillLevel {
  skillId: number;
  name: string;
  /** The skill's group in game data (Drones, Gunnery...); '' if unknown. */
  group: string;
  required: number;
  min: number;
  recommended: number | null;
}

export interface FitDetail {
  id: number;
  doctrineId: number;
  name: string;
  ship: { typeId: number; name: string };
  eft: string;
  items: FitItem[];
  /** The fit's role in its doctrine (DPS, Logi...), null if none. */
  role: string | null;
  /** Slot layout for the fitting view; null without SDE slot data. */
  layout: FitLayout | null;
  skills: SkillLevel[];
  /** 1 at creation, +1 for every manager change. */
  version: number;
  updatedAt: string;
  /** Items the fit may also carry; their skills don't count. */
  optional: { eft: string; items: FitItem[] };
  /** What the fit page needs of its doctrine (GET /fits/:id only). */
  doctrine?: { name: string; canManage: boolean; roleSuggestions: string[] };
}

export interface DoctrineFit { id: number; name: string; role: string | null; ship: { typeId: number; name: string }; updatedAt: string }

export interface DoctrineDetail {
  id: number;
  orgKind: OrgKind;
  orgId: number;
  name: string;
  description: string;
  canManage: boolean;
  /** Summaries; a fit's detail is its own request. */
  fits: DoctrineFit[];
  category: string | null;
  /** Roles used in the org's doctrines (managers only; else empty). */
  roleSuggestions: string[];
  /** Doctrine groups used in the org (managers only; else empty). */
  categorySuggestions: string[];
}

export type CloneState = 'alpha' | 'omega' | 'unknown';

export interface FitBadge {
  status: FitStatus;
  minTrainSeconds: number;
  recommendedTrainSeconds: number;
  /** The fit's minimum is above what an alpha clone can use. */
  minNeedsOmega: boolean;
  clone: CloneState;
}

export interface Gap {
  skillId: number;
  name: string;
  /** The skill's group in game data; '' if unknown. */
  group: string;
  have: number;
  need: number;
  injected: boolean;
  trainSeconds: number;
  queuedFinish: string | null;
  needsOmega: boolean;
}

export interface FitCheck extends FitBadge {
  missingMin: Gap[];
  missingRecommended: Gap[];
  /** The gaps as an EVE skill plan: a step per level, prerequisites first. */
  planMin: PlanStep[];
  planRecommended: PlanStep[];
  hasQueueScope: boolean;
  fetchedAt: string;
}

export interface PlanStep { skillId: number; level: number; name: string }

/** One character's result: badge null with an error code when its skills couldn't be read. */
export interface CharacterBadge { characterId: number; name: string; active: boolean; error: string | null; badge: FitBadge | null }

/** GET /api/doctrines/check: the active character's badges, and every character's. */
export interface CheckResponse {
  fits: Record<string, FitBadge>;
  fetchedAt: string | null;
  /** Why the active character's skills couldn't be read (then fits is empty); null when they were. */
  error: string | null;
  characters: { characterId: number; name: string; active: boolean; error: string | null; fits: Record<string, FitBadge> }[];
}


export interface UnknownLine { lineNo: number; text: string; reason: string }

export interface LevelChange {
  skillId: number;
  before: { min: number; recommended: number | null } | null;
  after: { min: number; recommended: number | null } | null;
}

export interface HistoryEntry {
  id: number;
  fitId: number | null;
  action: 'doctrine.create' | 'doctrine.update' | 'doctrine.delete' | 'fit.create' | 'fit.update' | 'fit.delete' | 'fit.levels' | 'fit.recompute';
  detail: { name?: string; nameBefore?: string; role?: string | null; roleBefore?: string | null;
    category?: string | null; categoryBefore?: string | null; fit?: string; ship?: string; eftReplaced?: boolean; optionalChanged?: boolean; descriptionChanged?: boolean; changes?: LevelChange[] };
  at: string;
  characterId: number | null;
  characterName: string | null;
}

export interface StatBar { used: number; total: number }
export interface StatLayer { hp: number; /** em, thermal, kinetic, explosive, 0..1 */ resists: [number, number, number, number] }
export interface FitStats {
  fitting: { cpu: StatBar; power: StatBar; calibration: StatBar; turrets: StatBar; launchers: StatBar };
  capacitor: { capacity: number; rechargeSeconds: number; usePerSecond: number; stable: boolean; stablePercent: number | null; lastsSeconds: number | null };
  offense: {
    weaponDps: number; weaponDpsSustained: number; weaponVolley: number; droneDps: number; fighterDps: number; fighterDpsSustained: number;
    weaponDpsSpooled: number | null; spoolSeconds: number | null;
  };
  defense: {
    ehp: number; shield: StatLayer; armor: StatLayer; hull: StatLayer;
    shieldRechargePerSecond: number; repairPerSecond: { shield: number; armor: number; hull: number };
  };
  navigation: { maxVelocity: number; alignSeconds: number; warpSpeed: number; signatureRadius: number; mass: number };
  targeting: { maxRange: number; scanResolution: number; maxTargets: number; sensorStrength: number };
  drones: { bandwidth: StatBar; bay: StatBar; active: number };
  fighters: { tubes: StatBar; squadrons: number };
  boosts: { buffId: number; value: number }[];
  targets: TargetRow[];
}
export type TargetKind = 'turret' | 'missile' | 'smartbomb' | 'web' | 'paint' | 'neut' | 'nos' | 'scram' | 'damp' | 'ecm'
  | 'remoteShield' | 'remoteArmor' | 'remoteCap' | 'disruptor' | 'other';
/** What a module type does to a target. value: % (web, paint, damp), per second (neut, nos, remote), points (scram, ecm). */
export interface TargetRow { typeId: number; name: string; count: number; kind: TargetKind; value: number | null; valueSpooled: number | null; range: number; falloff: number }
/** A skill the pilot is below for one fitted item (all prerequisites). */
export interface ItemGap { skillId: number; name: string; level: number; have: number }
export interface FitStatsResponse {
  skills: 'pilot' | 'all5';
  /** False when the pilot's skills couldn't be read: stats are all-V and nothing is flagged. */
  pilotAvailable: boolean;
  stats: FitStats | null;
  missing: Record<number, ItemGap[]>;
}

export type ModuleState = 'active' | 'overheated' | 'online' | 'offline';
export type BurstFamily = 'shield' | 'skirmish' | 'information' | 'armor';
export interface BoostOptions {
  charges: { typeId: number; name: string; family: BurstFamily }[];
  ships: { typeId: number; name: string; group: string }[];
}
export interface BoostChoice { charges: number[]; booster: number | null; mindlink: boolean }
