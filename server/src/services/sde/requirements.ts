import { db } from '../../db.js';

/**
 * Every skill needed to use all of `typeIds` (a fit's ship, modules, charges,
 * drones), including prerequisites of prerequisites, with the highest level
 * any of them asks for. Returns skill type id -> level.
 *
 * The recursive CTE uses UNION (not UNION ALL), so a (skill, level) pair is
 * visited once and the walk ends even if the data ever held a cycle.
 */
export async function resolveRequiredSkills(typeIds: number[]): Promise<Map<number, number>> {
  const ids = [...new Set(typeIds.filter((n) => Number.isInteger(n) && n > 0))];
  if (ids.length === 0) return new Map();
  const { rows } = await db.query<{ skill_id: number; level: number }>(
    `WITH RECURSIVE req (skill_id, level) AS (
       SELECT skill_id, level FROM sde_type_skills WHERE type_id = ANY($1::int[])
       UNION
       SELECT s.skill_id, s.level FROM sde_type_skills s JOIN req r ON s.type_id = r.skill_id
     )
     SELECT skill_id, MAX(level)::int AS level FROM req GROUP BY skill_id`,
    [ids],
  );
  return new Map(rows.map((r) => [r.skill_id, r.level]));
}
