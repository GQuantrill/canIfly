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

import { ringSlots } from './fitting';

describe('ringSlots', () => {
  const layout = (high: number, mid: number, low: number, rig: number) => ({
    slots: { high, mid, low, rig, subsystem: 0 },
    modules: { high: [{ typeId: 1, name: 'Gun' }], mid: [], low: [], rig: [], subsystem: [] },
  });
  it('centres the highs on top and goes clockwise through the racks', () => {
    const { slots } = ringSlots(layout(1, 1, 1, 1));
    expect(slots.map((s) => s.kind)).toEqual(['high', 'mid', 'low', 'rig']);
    expect(slots[0]).toMatchObject({ module: { name: 'Gun' }, x: 50 });
    expect(slots[0].y).toBeLessThan(10);       // top
    expect(slots[1].x).toBeGreaterThan(50);    // right side next
    expect(slots[1].module).toBeNull();
  });
  it('shrinks the spacing for big fits so slots never overlap', () => {
    const small = ringSlots(layout(3, 3, 4, 3)).spacing;
    const big = ringSlots(layout(8, 8, 8, 3)).spacing;
    expect(big).toBeLessThan(small);
    const { slots } = ringSlots(layout(8, 8, 8, 3));
    const d = Math.hypot(slots[0].x - slots[1].x, slots[0].y - slots[1].y);
    expect(d).toBeGreaterThan(7);
  });
});

describe('ringSlots order', () => {
  it('keeps each rack in the listed order, empties in place', () => {
    const a = { typeId: 1, name: 'A' }, b = { typeId: 2, name: 'B' };
    const { slots } = ringSlots({
      slots: { high: 0, mid: 4, low: 0, rig: 0, subsystem: 0 },
      modules: { high: [], mid: [a, null, b, a], low: [], rig: [], subsystem: [] },
    });
    expect(slots.map((s) => s.module?.name ?? null)).toEqual(['A', null, 'B', 'A']);
  });
});
