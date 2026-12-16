// Pure skill math and fit evaluation: no DB, no ESI.
//
// Skill points for a level are 250 * rank * sqrt(32)^(level-1), rounded up,
// which for rank 1 gives the table below. A pilot trains (primary +
// secondary / 2) SP per minute. Omega rate only: alpha clones train at half
// speed and are capped by active_skill_level, which we report but don't model.

const SP_RANK1 = [0, 250, 1415, 8000, 45255, 256000] as const;

export function spForLevel(rank: number, level: number): number {
  const l = Math.max(0, Math.min(5, Math.trunc(level)));
  return Math.round(SP_RANK1[l] * rank);
}

export interface Attributes { charisma: number; intelligence: number; memory: number; perception: number; willpower: number }

// Dogma attribute ids for the five character attributes (sde_skills columns).
const ATTR_BY_ID: Record<number, keyof Attributes> = {
  164: 'charisma', 165: 'intelligence', 166: 'memory', 167: 'perception', 168: 'willpower',
};

export function spPerMinute(attrs: Attributes, primaryId: number | null, secondaryId: number | null): number {
  const p = primaryId != null && ATTR_BY_ID[primaryId] ? attrs[ATTR_BY_ID[primaryId]] : 0;
  const s = secondaryId != null && ATTR_BY_ID[secondaryId] ? attrs[ATTR_BY_ID[secondaryId]] : 0;
  return p + s / 2;
}

export interface SkillInfo { rank: number; primary: number | null; secondary: number | null }
export interface PilotSkill { active: number; trained: number; sp: number }
export interface QueueEntry { skillId: number; level: number; finish: string | null }

export interface Requirement { skillId: number; min: number; recommended: number | null }

export interface Gap {
  skillId: number;
  have: number;            // active level (0 if not injected)
  need: number;
  injected: boolean;
  trainSeconds: number;    // from current SP to the needed level
  queuedFinish: string | null; // when the queue reaches `need`, if it does
}

export type FitStatus = 'can_fly' | 'min_only' | 'missing';

export interface FitCheck {
  status: FitStatus;
  missingMin: Gap[];
  missingRecommended: Gap[];
  minTrainSeconds: number;
  recommendedTrainSeconds: number;
}

/**
 * How far a pilot is from a fit. Uses ACTIVE levels (what an alpha clone can
 * actually use). Training time for a skill goes from the SP the pilot already
 * has in it (part-trained levels count) to the target level's SP.
 */
export function checkFit(
  reqs: Requirement[],
  pilot: Map<number, PilotSkill>,
  info: Map<number, SkillInfo>,
  attrs: Attributes,
  queue: QueueEntry[] = [],
): FitCheck {
  const gap = (skillId: number, need: number): Gap | null => {
    const p = pilot.get(skillId);
    const have = p?.active ?? 0;
    if (have >= need) return null;
    const i = info.get(skillId);
    let trainSeconds = 0;
    if (i) {
      const rate = spPerMinute(attrs, i.primary, i.secondary);
      const remaining = Math.max(0, spForLevel(i.rank, need) - (p?.sp ?? 0));
      trainSeconds = rate > 0 ? Math.ceil((remaining / rate) * 60) : 0;
    }
    const q = queue.find((e) => e.skillId === skillId && e.level >= need);
    return { skillId, have, need, injected: p !== undefined, trainSeconds, queuedFinish: q?.finish ?? null };
  };

  const missingMin: Gap[] = [];
  const missingRecommended: Gap[] = [];
  for (const r of reqs) {
    const gMin = r.min > 0 ? gap(r.skillId, r.min) : null;
    if (gMin) missingMin.push(gMin);
    const target = r.recommended ?? 0;
    const gRec = target > r.min ? gap(r.skillId, target) : gMin;
    if (gRec) missingRecommended.push(gRec);
  }
  const sum = (gs: Gap[]) => gs.reduce((t, g) => t + g.trainSeconds, 0);
  const status: FitStatus = missingMin.length > 0 ? 'missing' : missingRecommended.length > 0 ? 'min_only' : 'can_fly';
  return {
    status,
    missingMin,
    missingRecommended,
    minTrainSeconds: sum(missingMin),
    recommendedTrainSeconds: sum(missingRecommended),
  };
}
