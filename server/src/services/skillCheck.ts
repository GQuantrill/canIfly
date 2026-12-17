// Pure skill math and fit evaluation: no DB, no ESI.
//
// Skill points for a level are 250 * rank * sqrt(32)^(level-1), rounded up,
// which for rank 1 gives the table below. A pilot trains (primary +
// secondary / 2) SP per minute; an alpha clone at half that. An alpha can
// only USE each skill up to its alpha cap (sde_alpha_caps): ESI reports that
// as active_skill_level below trained_skill_level.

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

export type CloneState = 'alpha' | 'omega' | 'unknown';

/**
 * ESI doesn't say which clone a pilot is in. Any skill held back (active <
 * trained) means alpha; any skill USED above its alpha cap means omega;
 * otherwise we can't tell (and time it as omega).
 */
export function detectClone(skills: Map<number, PilotSkill>, alphaCaps: Map<number, number>): CloneState {
  let omega = false;
  for (const [id, s] of skills) {
    if (s.active < s.trained) return 'alpha';
    if (s.active > (alphaCaps.get(id) ?? 0)) omega = true;
  }
  return omega ? 'omega' : 'unknown';
}

export interface CheckOptions {
  alphaCaps?: Map<number, number>;
  clone?: CloneState;
}

export interface Gap {
  skillId: number;
  have: number;            // active level (0 if not injected)
  need: number;
  injected: boolean;
  trainSeconds: number;    // from current SP to the needed level
  queuedFinish: string | null; // when the queue reaches `need`, if it does
  needsOmega: boolean;     // `need` is above the alpha cap
}

export type FitStatus = 'can_fly' | 'min_only' | 'missing';

export interface FitCheck {
  status: FitStatus;
  missingMin: Gap[];
  missingRecommended: Gap[];
  minTrainSeconds: number;
  recommendedTrainSeconds: number;
  /** The fit's minimum is beyond what any alpha clone can use. */
  minNeedsOmega: boolean;
  clone: CloneState;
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
  opts: CheckOptions = {},
): FitCheck {
  const caps = opts.alphaCaps;
  const clone = opts.clone ?? 'unknown';
  const overCap = (skillId: number, level: number) => caps !== undefined && level > (caps.get(skillId) ?? 0);
  const gap = (skillId: number, need: number): Gap | null => {
    const p = pilot.get(skillId);
    const have = p?.active ?? 0;
    if (have >= need) return null;
    const i = info.get(skillId);
    let trainSeconds = 0;
    if (i) {
      const rate = spPerMinute(attrs, i.primary, i.secondary) * (clone === 'alpha' ? 0.5 : 1);
      const remaining = Math.max(0, spForLevel(i.rank, need) - (p?.sp ?? 0));
      trainSeconds = rate > 0 ? Math.ceil((remaining / rate) * 60) : 0;
    }
    const q = queue.find((e) => e.skillId === skillId && e.level >= need);
    return { skillId, have, need, injected: p !== undefined, trainSeconds, queuedFinish: q?.finish ?? null, needsOmega: overCap(skillId, need) };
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
    minNeedsOmega: reqs.some((r) => r.min > 0 && overCap(r.skillId, r.min)),
    clone,
  };
}

/** One line of a skill plan: train this skill to this level. */
export interface PlanStep { skillId: number; level: number }

/**
 * The gaps as a skill plan in an order the game accepts: every level from the
 * one trained up to the one needed (EVE's import adds one line per level), and
 * each skill only after the levels of its prerequisites. `prereqs` = each
 * skill's DIRECT requirements (SDE). Prerequisites that aren't gaps are taken
 * as trained. Cheaper skills first among those free to go.
 */
export function skillPlan(gaps: Gap[], prereqs: Map<number, { skillId: number; level: number }[]>): PlanStep[] {
  const gapOf = new Map(gaps.map((g) => [g.skillId, g]));
  const done = new Map<number, number>(); // skill -> highest level already in the plan
  const out: PlanStep[] = [];
  const visiting = new Set<string>();
  const visit = (skillId: number, level: number) => {
    const g = gapOf.get(skillId);
    if (!g || level <= Math.max(g.have, done.get(skillId) ?? 0)) return;
    const key = `${skillId}:${level}`;
    if (visiting.has(key)) return; // a loop in the data: don't recurse forever
    visiting.add(key);
    if (level > 1) visit(skillId, level - 1);
    for (const p of prereqs.get(skillId) ?? []) visit(p.skillId, p.level);
    visiting.delete(key);
    if (level > (done.get(skillId) ?? 0)) { done.set(skillId, level); out.push({ skillId, level }); }
  };
  for (const g of [...gaps].sort((a, b) => a.trainSeconds - b.trainSeconds || a.skillId - b.skillId)) visit(g.skillId, g.need);
  return out;
}

/**
 * The gaps plus every prerequisite the pilot hasn't trained, for a skill
 * plan: `required` = all prerequisites of the gap skills, any depth, at the
 * highest level any of them needs. A fit's own requirements already hold
 * these, but a skill a manager added by hand may need more. A gap whose level
 * a prerequisite needs higher is raised.
 */
export function withPrerequisites(gaps: Gap[], required: Map<number, number>, pilot: Map<number, PilotSkill>): Gap[] {
  const out = new Map(gaps.map((g) => [g.skillId, { ...g }]));
  for (const [skillId, level] of required) {
    const have = pilot.get(skillId)?.active ?? 0;
    if (have >= level) continue;
    const g = out.get(skillId);
    if (g) g.need = Math.max(g.need, level);
    else out.set(skillId, { skillId, have, need: level, injected: pilot.has(skillId), trainSeconds: 0, queuedFinish: null, needsOmega: false });
  }
  return [...out.values()];
}
