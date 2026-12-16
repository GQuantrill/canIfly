import type { SkillLevel } from '../api/types';

/** Skills by game-data group (Drones, Gunnery...), groups and skills A-Z. */
export function groupSkills(skills: SkillLevel[]): [string, SkillLevel[]][] {
  const by = new Map<string, SkillLevel[]>();
  for (const s of skills) {
    if (!by.has(s.group)) by.set(s.group, []);
    by.get(s.group)!.push(s);
  }
  return [...by.entries()]
    .sort(([a], [b]) => (a === '' ? 1 : b === '' ? -1 : a.localeCompare(b)))
    .map(([g, list]) => [g, [...list].sort((x, y) => x.name.localeCompare(y.name))]);
}
