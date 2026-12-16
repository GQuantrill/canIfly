import { describe, it, expect } from 'vitest';
import type { TFunction } from 'i18next';
import { formatDuration, levelLabel } from './format';

const t = ((key: string, o?: { n: number }) => (o ? `${o.n}${key.slice(5)}` : key)) as unknown as TFunction;

describe('formatDuration', () => {
  it('shows days and hours, or hours and minutes', () => {
    expect(formatDuration(t, 0)).toBe('time.none');
    expect(formatDuration(t, 30)).toBe('time.underMinute');
    expect(formatDuration(t, 61)).toBe('2m');
    expect(formatDuration(t, 3 * 3600 + 5 * 60)).toBe('3h 5m');
    expect(formatDuration(t, 2 * 86400 + 4 * 3600 + 13 * 60)).toBe('2d 4h');
    expect(formatDuration(t, 86400)).toBe('1d');
  });
  it('writes levels in roman numerals', () => {
    expect([0, 1, 5, 9].map(levelLabel)).toEqual(['0', 'I', 'V', 'V']);
  });
});

import { groupSkills } from './skills';

describe('groupSkills', () => {
  const s = (name: string, group: string) => ({ skillId: name.length, name, group, required: 1, min: 1, recommended: null });
  it('groups by game-data group, A-Z, unknown group last', () => {
    const out = groupSkills([s('Light Drone Operation', 'Drones'), s('Gunnery', 'Gunnery'), s('Odd', ''), s('Drones', 'Drones')]);
    expect(out.map(([g, list]) => [g, list.map((x) => x.name)])).toEqual([
      ['Drones', ['Drones', 'Light Drone Operation']],
      ['Gunnery', ['Gunnery']],
      ['', ['Odd']],
    ]);
  });
});
