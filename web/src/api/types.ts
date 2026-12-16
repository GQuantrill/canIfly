// Shapes of the server's /api/doctrines and /api/fits answers.

export type OrgKind = 'corp' | 'alliance';
export type FitStatus = 'can_fly' | 'min_only' | 'missing';

export interface OrgInfo { kind: OrgKind; id: number; name: string | null; canManage: boolean }

export interface FitSummary { id: number; name: string; role: string | null; shipTypeId: number; shipName: string }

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
  modules: Record<SlotKind, ({ typeId: number; name: string } | null)[]>;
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
  updatedAt: string;
}

export interface DoctrineDetail {
  id: number;
  orgKind: OrgKind;
  orgId: number;
  name: string;
  description: string;
  canManage: boolean;
  fits: FitDetail[];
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
  hasQueueScope: boolean;
  fetchedAt: string;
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
    category?: string | null; categoryBefore?: string | null; fit?: string; ship?: string; eftReplaced?: boolean; descriptionChanged?: boolean; changes?: LevelChange[] };
  at: string;
  characterId: number | null;
  characterName: string | null;
}
