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

const rm = (typeId: number, name: string) => ({ typeId, name, key: `${typeId}.0`, canActivate: true, canOverheat: false, offline: false });


describe('ringSlots', () => {
  const layout = (high: number, mid: number, low: number, rig: number) => ({
    slots: { high, mid, low, rig, subsystem: 0 },
    modules: { high: [rm(1, 'Gun')], mid: [], low: [], rig: [], subsystem: [] },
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
    const a = rm(1, 'A'), b = rm(2, 'B');
    const { slots } = ringSlots({
      slots: { high: 0, mid: 4, low: 0, rig: 0, subsystem: 0 },
      modules: { high: [], mid: [a, null, b, a], low: [], rig: [], subsystem: [] },
    });
    expect(slots.map((s) => s.module?.name ?? null)).toEqual(['A', null, 'B', 'A']);
  });
});

import { defaultState, nextState, readFitParams, statsQuery, validStates, writeFitParams } from './fitting';

describe('module states', () => {
  const act = { ...rm(1, 'Web'), canOverheat: true };
  const passive = { ...rm(2, 'Plate'), canActivate: false };
  it('cycles like the fitting window', () => {
    expect(defaultState(act)).toBe('active');
    expect(defaultState(passive)).toBe('online');
    expect(defaultState({ ...act, offline: true })).toBe('offline');
    expect(['active', 'overheated', 'online', 'offline'].map((s) => nextState(act, s as never))).toEqual(['overheated', 'online', 'offline', 'active']);
    expect(nextState({ ...act, canOverheat: false }, 'active')).toBe('online');
    expect(nextState(passive, 'online')).toBe('offline');
    expect(nextState(passive, 'offline')).toBe('online');
  });
  it('builds the stats query', () => {
    expect(statsQuery({}, { charges: [], booster: 5, mindlink: true })).toBe('');
    expect(statsQuery({ '4.0': 'overheated', '2.1': 'offline' }, { charges: [42695, 42696], booster: 22468, mindlink: true }))
      .toBe('&states=4.0%3Ah%2C2.1%3Af&boosts=42695%2C42696&booster=22468&mindlink=1');
  });
});

describe('fit page address', () => {
  it('round-trips states and boosts, and drops junk', () => {
    const states = { '4.0': 'overheated' as const, '2.1': 'offline' as const };
    const boosts = { charges: [42695], booster: 22468, mindlink: true };
    expect(readFitParams(writeFitParams(states, boosts))).toEqual({ states, boosts });
    expect(readFitParams(new URLSearchParams('st=4.0:h,x.y:a,5.0:z,6:f&boosts=1,abc,2&booster=oops'))).toEqual({
      states: { '4.0': 'overheated' }, boosts: { charges: [1, 2], booster: null, mindlink: false },
    });
    expect(writeFitParams({}, { charges: [], booster: null, mindlink: false }).toString()).toBe('');
  });
});

describe('validStates', () => {
  it('keeps only states a module can be in, and drops defaults and unknown keys', () => {
    const gun = { ...rm(1, 'Gun'), key: '3.0', canOverheat: true };
    const plate = { ...rm(2, 'Plate'), key: '5.0', canActivate: false };
    const layout = { slots: { high: 1, mid: 0, low: 1, rig: 0, subsystem: 0 }, modules: { high: [gun], mid: [], low: [plate], rig: [], subsystem: [] } };
    expect(validStates(layout, { '3.0': 'overheated', '5.0': 'overheated', '9.0': 'offline' })).toEqual({ '3.0': 'overheated' });
    expect(validStates(layout, { '3.0': 'active', '5.0': 'offline' })).toEqual({ '5.0': 'offline' });
    expect(validStates(null, { '3.0': 'offline' })).toEqual({});
  });
});
