import { db } from '../db.js';
import { checkFit, detectClone, skillPlan, withPrerequisites, type FitCheck, type Gap, type Requirement, type SkillInfo } from './skillCheck.js';
import { resolveRequiredSkills } from './sde/requirements.js';
import type { PilotSkills } from './pilotSkills.js';

let alphaCapsCache: Promise<Map<number, number> | undefined> | null = null;

/** Alpha clone skill caps (SDE data: cached until the next import). Undefined when none were imported. */
function alphaCaps(): Promise<Map<number, number> | undefined> {
  alphaCapsCache ??= db.query<{ skill_id: number; level: number }>(`SELECT skill_id, level FROM sde_alpha_caps`)
    .then(({ rows }) => (rows.length > 0 ? new Map(rows.map((r) => [r.skill_id, r.level])) : undefined))
    .catch((err) => { alphaCapsCache = null; throw err; });
  return alphaCapsCache;
}

/** Forget cached SDE-derived data (after an import). */
export function clearFitCheckCache(): void { alphaCapsCache = null; }

/**
 * Evaluate stored fits for several pilots: the fits' requirements are read
 * once and every pilot is checked against them in memory. One map per pilot,
 * in order. Fits with no skill rows are can_fly.
 */
export async function checkFitsFor(fitIds: number[], pilots: PilotSkills[]): Promise<Map<number, FitCheck>[]> {
  if (fitIds.length === 0 || pilots.length === 0) return pilots.map(() => new Map());
  const { rows } = await db.query<{ fit_id: number; skill_id: number; min: number; recommended: number | null;
    rank: number | null; primary_attribute: number | null; secondary_attribute: number | null }>(
    `SELECT l.fit_id, l.skill_type_id AS skill_id, l.min_level AS min, l.recommended_level AS recommended,
            s.rank, s.primary_attribute, s.secondary_attribute
       FROM fit_skill_levels l LEFT JOIN sde_skills s ON s.type_id = l.skill_type_id
      WHERE l.fit_id = ANY($1::int[])`, [fitIds]);
  const reqs = new Map<number, Requirement[]>();
  const info = new Map<number, SkillInfo>();
  for (const r of rows) {
    if (!reqs.has(r.fit_id)) reqs.set(r.fit_id, []);
    reqs.get(r.fit_id)!.push({ skillId: r.skill_id, min: r.min, recommended: r.recommended });
    if (r.rank !== null) info.set(r.skill_id, { rank: r.rank, primary: r.primary_attribute, secondary: r.secondary_attribute });
  }
  // No caps imported (older SDE import): don't guess about alphas at all.
  const caps = await alphaCaps();
  return pilots.map((pilot) => {
    const clone = caps ? detectClone(pilot.skills, caps) : 'unknown';
    const out = new Map<number, FitCheck>();
    for (const id of fitIds) {
      out.set(id, checkFit(reqs.get(id) ?? [], pilot.skills, info, pilot.attributes, pilot.queue, { alphaCaps: caps, clone }));
    }
    return out;
  });
}

/** Evaluate stored fits for one pilot. */
export async function checkFits(fitIds: number[], pilot: PilotSkills): Promise<Map<number, FitCheck>> {
  return (await checkFitsFor(fitIds, [pilot]))[0];
}

/** Skill names for display. */
export async function skillNames(ids: number[]): Promise<Map<number, string>> {
  if (ids.length === 0) return new Map();
  const { rows } = await db.query<{ id: number; name: string }>(
    `SELECT id, name FROM sde_types WHERE id = ANY($1::int[])`, [[...new Set(ids)]]);
  return new Map(rows.map((r) => [r.id, r.name]));
}

/** Skill names and game-data groups (Drones, Gunnery...; '' if unknown). */
export async function skillLabels(ids: number[]): Promise<Map<number, { name: string; group: string }>> {
  if (ids.length === 0) return new Map();
  const { rows } = await db.query<{ id: number; name: string; group: string }>(
    `SELECT t.id, t.name, COALESCE(g.name, '') AS "group"
       FROM sde_types t LEFT JOIN sde_groups g ON g.id = t.group_id
      WHERE t.id = ANY($1::int[])`, [[...new Set(ids)]]);
  return new Map(rows.map((r) => [r.id, { name: r.name, group: r.group }]));
}

/**
 * The gaps as an EVE skill plan, named: every prerequisite the pilot lacks is
 * filled in (at any depth, whether or not the fit lists it), and each skill
 * comes after its prerequisites, one step per level.
 */
export async function skillPlanFor(gaps: Gap[], pilot: PilotSkills): Promise<{ skillId: number; level: number; name: string }[]> {
  if (gaps.length === 0) return [];
  const all = withPrerequisites(gaps, await resolveRequiredSkills(gaps.map((g) => g.skillId)), pilot.skills);
  const ids = all.map((g) => g.skillId);
  const [{ rows }, names] = await Promise.all([
    db.query<{ type_id: number; skill_id: number; level: number }>(
      `SELECT type_id, skill_id, level FROM sde_type_skills WHERE type_id = ANY($1::int[])`, [ids]),
    skillNames(ids),
  ]);
  const prereqs = new Map<number, { skillId: number; level: number }[]>();
  for (const r of rows) prereqs.set(r.type_id, [...(prereqs.get(r.type_id) ?? []), { skillId: r.skill_id, level: r.level }]);
  return skillPlan(all, prereqs).map((p) => ({ ...p, name: names.get(p.skillId) ?? `#${p.skillId}` }));
}
