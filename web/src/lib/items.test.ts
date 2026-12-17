import { describe, it, expect } from 'vitest';
import type { FitItem, FitLayout } from '../api/types';
import { groupItems } from './items';

const item = (typeId: number, categoryId: number, qty: number, fitted?: number): FitItem =>
  ({ typeId, name: `#${typeId}`, categoryId, qty, fitted, countsForSkills: true });
const mod = (typeId: number) => ({ typeId, name: '', key: `${typeId}.0`, canActivate: true, canOverheat: false, offline: false });
const layout: FitLayout = {
  slots: { high: 2, mid: 1, low: 1, rig: 1, subsystem: 0 },
  modules: { high: [mod(1)], mid: [mod(2)], low: [mod(3)], rig: [mod(4)], subsystem: [] },
};
const shape = (g: ReturnType<typeof groupItems>) => g.map(([k, list]) => [k, list.map((i) => `${i.typeId}x${i.qty}`)]);

describe('groupItems', () => {
  it('puts modules under their rack, then charges, drones, implants, cargo', () => {
    expect(shape(groupItems([
      item(3, 7, 1, 1), item(1, 7, 2, 2), item(2, 7, 1, 1), item(4, 7, 1, 1),
      item(10, 8, 1000, 0), item(11, 18, 5, 0), item(12, 20, 1, 1), item(13, 4, 10, 0),
    ], layout))).toEqual([
      ['high', ['1x2']], ['mid', ['2x1']], ['low', ['3x1']], ['rig', ['4x1']],
      ['charge', ['10x1000']], ['drone', ['11x5']], ['implant', ['12x1']], ['cargo', ['13x10']],
    ]);
  });
  it('lists spare modules carried in cargo apart from the fitted ones', () => {
    expect(shape(groupItems([item(2, 7, 3, 1)], layout))).toEqual([['mid', ['2x1']], ['cargo', ['2x2']]]);
  });
  it('without a slot for a module (no layout, optional items), groups it as a module', () => {
    expect(shape(groupItems([item(2, 7, 1), item(9, 87, 3)], null))).toEqual([['module', ['2x1']], ['fighter', ['9x3']]]);
  });
});
