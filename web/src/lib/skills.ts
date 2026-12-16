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

const STORE_KEY = 'canifly.foldedSkillGroups';

/** Everything stored, as an object; anything unreadable counts as empty. */
function readStore(): Record<string, unknown> {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(STORE_KEY) ?? '{}');
    return raw && typeof raw === 'object' && !Array.isArray(raw) ? raw as Record<string, unknown> : {};
  } catch {
    return {};
  }
}

/** Folded groups for one table kind; bad or missing data = none folded. */
function readFolded(scope: string): Set<string> {
  const list = readStore()[scope];
  return new Set(Array.isArray(list) ? list.filter((g): g is string => typeof g === 'string').slice(0, 200) : []);
}

function writeFolded(scope: string, folded: Set<string>) {
  try {
    localStorage.setItem(STORE_KEY, JSON.stringify({ ...readStore(), [scope]: [...folded] }));
  } catch {
    // Storage full or blocked (private mode): folding still works for this page.
  }
}

/**
 * Which skill groups are folded away; all open to start. Remembered in this
 * browser per scope ('skills' = a fit's full list, 'gaps' = missing skills),
 * so folding a group in the full list never hides skills a pilot is missing.
 * 'roles' and 'groups' fold fit roles and doctrine groups, keyed per doctrine/org.
 */
export function useCollapsed(scope: 'skills' | 'gaps' | 'roles' | 'groups') {
  const [closed, setClosed] = useState<Set<string>>(() => readFolded(scope));
  const toggle = (g: string) => setClosed((c) => {
    const next = new Set(c);
    if (next.has(g)) next.delete(g); else next.add(g);
    writeFolded(scope, next);
    return next;
  });
  return { isOpen: (g: string) => !closed.has(g), toggle };
}
