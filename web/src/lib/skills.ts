import { useState } from 'react';

/** Skills by game-data group (Drones, Gunnery...), groups and skills A-Z. */
export function groupSkills<T extends { name: string; group: string }>(skills: T[]): [string, T[]][] {
  const by = new Map<string, T[]>();
  for (const s of skills) {
    if (!by.has(s.group)) by.set(s.group, []);
    by.get(s.group)!.push(s);
  }
  return [...by.entries()]
    .sort(([a], [b]) => (a === '' ? 1 : b === '' ? -1 : a.localeCompare(b)))
    .map(([g, list]) => [g, [...list].sort((x, y) => x.name.localeCompare(y.name))]);
}

/** Which skill groups are folded away; all open to start. */
export function useCollapsed() {
  const [closed, setClosed] = useState<Set<string>>(new Set());
  const toggle = (g: string) => setClosed((c) => {
    const next = new Set(c);
    if (next.has(g)) next.delete(g); else next.add(g);
    return next;
  });
  return { isOpen: (g: string) => !closed.has(g), toggle };
}
