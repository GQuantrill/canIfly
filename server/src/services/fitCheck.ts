import { db } from '../db.js';
import { checkFit, detectClone, type FitCheck, type Requirement, type SkillInfo } from './skillCheck.js';
import type { PilotSkills } from './pilotSkills.js';

/** Evaluate stored fits for a pilot. Fits with no skill rows are can_fly. */
export async function checkFits(fitIds: number[], pilot: PilotSkills): Promise<Map<number, FitCheck>> {
  const out = new Map<number, FitCheck>();
  if (fitIds.length === 0) return out;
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
  const { rows: capRows } = await db.query<{ skill_id: number; level: number }>(`SELECT skill_id, level FROM sde_alpha_caps`);
  // No caps imported (older SDE import): don't guess about alphas at all.
  const alphaCaps = capRows.length > 0 ? new Map(capRows.map((r) => [r.skill_id, r.level])) : undefined;
  const clone = alphaCaps ? detectClone(pilot.skills, alphaCaps) : 'unknown';
  for (const id of fitIds) {
    out.set(id, checkFit(reqs.get(id) ?? [], pilot.skills, info, pilot.attributes, pilot.queue, { alphaCaps, clone }));
  }
  return out;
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
