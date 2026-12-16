// Shapes of the server's /api/doctrines and /api/fits answers.

export type OrgKind = 'corp' | 'alliance';
export type FitStatus = 'can_fly' | 'min_only' | 'missing';

export interface OrgInfo { kind: OrgKind; id: number; name: string | null; canManage: boolean }

export interface FitSummary { id: number; name: string; shipTypeId: number; shipName: string }

export interface DoctrineSummary {
  id: number;
  orgKind: OrgKind;
  orgId: number;
  name: string;
  description: string;
  fits: FitSummary[];
}

export interface FitItem { typeId: number; name: string; categoryId: number; qty: number; countsForSkills: boolean }

export interface SkillLevel { skillId: number; name: string; required: number; min: number; recommended: number | null }

export interface FitDetail {
  id: number;
  doctrineId: number;
  name: string;
  ship: { typeId: number; name: string };
  eft: string;
  items: FitItem[];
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
}

export interface FitBadge { status: FitStatus; minTrainSeconds: number; recommendedTrainSeconds: number }

export interface Gap {
  skillId: number;
  name: string;
  have: number;
  need: number;
  injected: boolean;
  trainSeconds: number;
  queuedFinish: string | null;
}

export interface FitCheck extends FitBadge {
  missingMin: Gap[];
  missingRecommended: Gap[];
  hasQueueScope: boolean;
  fetchedAt: string;
}

export interface UnknownLine { lineNo: number; text: string; reason: string }
