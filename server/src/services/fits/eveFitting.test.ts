import { describe, it, expect } from 'vitest';
import { versionedName, toEsiFitting } from './eveFitting.js';
import type { FitItem } from './resolve.js';

const item = (typeId: number, categoryId: number, qty: number, fitted = 0): FitItem =>
  ({ typeId, name: `#${typeId}`, categoryId, qty, fitted, countsForSkills: true });
const mod = (typeId: number) => ({ typeId, name: '', key: '', canActivate: true, canOverheat: false, offline: false });

describe('toEsiFitting', () => {
  it('slots modules in pasted order, keeps empty slots, sends drones to the bay and the rest to cargo', () => {
    const fit = {
      name: 'Fleet Rifter', shipTypeId: 587,
      layout: { slots: { high: 3, mid: 2, low: 2, rig: 1, subsystem: 0 },
        modules: { high: [mod(10), null, mod(10)], mid: [mod(20)], low: [mod(30)], rig: [], subsystem: [] } },
      items: [item(10, 7, 3, 2), item(20, 7, 1, 1), item(30, 7, 1, 1), item(40, 8, 500), item(50, 18, 5), item(60, 20, 1)],
    };
    const f = toEsiFitting(fit, 'Rifters', [item(70, 87, 2), item(80, 7, 1)]);
    expect(f).toMatchObject({ name: 'Fleet Rifter', description: 'canIfly: Rifters', ship_type_id: 587 });
    expect(f.items).toEqual(expect.arrayContaining([
      { type_id: 10, flag: 'HiSlot0', quantity: 1 }, { type_id: 10, flag: 'HiSlot2', quantity: 1 },
      { type_id: 20, flag: 'MedSlot0', quantity: 1 }, { type_id: 30, flag: 'LoSlot0', quantity: 1 },
      { type_id: 10, flag: 'Cargo', quantity: 1 }, // the spare
      { type_id: 40, flag: 'Cargo', quantity: 500 }, { type_id: 50, flag: 'DroneBay', quantity: 5 },
      { type_id: 60, flag: 'Cargo', quantity: 1 },
      { type_id: 70, flag: 'FighterBay', quantity: 2 }, { type_id: 80, flag: 'Cargo', quantity: 1 }, // optional
    ]));
    expect(f.items).toHaveLength(10);
    expect(f.items.some((i) => i.flag === 'HiSlot1')).toBe(false);
  });
  it('caps the name at 50 characters and puts modules in cargo without slot data', () => {
    const f = toEsiFitting({ name: 'x'.repeat(80), shipTypeId: 1, layout: null, items: [item(10, 7, 2, 2)] }, 'D');
    expect(f.name).toHaveLength(50);
    expect(f.items).toEqual([{ type_id: 10, flag: 'Cargo', quantity: 2 }]);
  });
});

describe('versionedName', () => {
  it('adds the version, shortening the name and never the version to fit 50', () => {
    expect(versionedName(' Fleet Rifter ', 3)).toBe('Fleet Rifter v3');
    const long = versionedName('x'.repeat(60), 12);
    expect(long).toHaveLength(50);
    expect(long.endsWith(' v12')).toBe(true);
  });
});
