import { describe, it, expect } from 'vitest';
import { Fit, penalized, type DogmaData, type Effect, type TypeData } from './dogma.js';
import { capacitorStability } from './stats.js';

const T = (typeId: number, categoryId: number, attrs: Record<number, number>, effects: number[] = [], groupId = 1): TypeData =>
  ({ typeId, groupId, categoryId, attrs, effects });
const eff = (id: number, category: number, modifiers: Effect['modifiers']): Effect =>
  ({ id, name: `e${id}`, category, durationAttr: null, dischargeAttr: null, modifiers });

// Attr 1000 = a non-stackable ship stat, 1001 = a module's bonus, 1002 = a skill's bonus.
const data = (effects: Effect[]): DogmaData => ({
  attrs: new Map([[1000, { defaultValue: 0, stackable: false, highIsGood: true }], [280, { defaultValue: 0, stackable: true, highIsGood: true }]]),
  effects: new Map(effects.map((e) => [e.id, e])),
  types: new Map(),
});
const char = T(1373, 1, {});

describe('dogma engine', () => {
  it('scales a skill bonus by level and applies it to the ship', () => {
    const d = data([
      eff(1, 0, [{ func: 'ItemModifier', domain: 'itemID', modifiedAttributeID: 1002, modifyingAttributeID: 280, operation: 0 }]),
      eff(2, 0, [{ func: 'ItemModifier', domain: 'shipID', modifiedAttributeID: 1000, modifyingAttributeID: 1002, operation: 6 }]),
    ]);
    const fit = new Fit(d, char, T(587, 6, { 1000: 1000 }));
    fit.add('skill', T(50, 16, { 1002: 5 }, [1, 2]), { fixed: new Map([[280, 4]]) });
    expect(fit.attr(fit.ship, 1000)).toBeCloseTo(1200);
  });

  it('stacking-penalizes modules on a non-stackable attribute', () => {
    const d = data([eff(3, 0, [{ func: 'ItemModifier', domain: 'shipID', modifiedAttributeID: 1000, modifyingAttributeID: 1001, operation: 6 }])]);
    const fit = new Fit(d, char, T(587, 6, { 1000: 100 }));
    for (let i = 0; i < 3; i++) fit.add('module', T(10, 7, { 1001: 10 }, [3]));
    expect(fit.attr(fit.ship, 1000)).toBeCloseTo(100 * 1.1 * (1 + 0.1 * Math.exp(-((1 / 2.67) ** 2))) * (1 + 0.1 * Math.exp(-((2 / 2.67) ** 2))));
  });

  it('does not penalize hull bonuses, and skips offline modules', () => {
    const d = data([eff(3, 0, [{ func: 'ItemModifier', domain: 'shipID', modifiedAttributeID: 1000, modifyingAttributeID: 1001, operation: 6 }])]);
    const fit = new Fit(d, char, T(587, 6, { 1000: 100, 1001: 10 }, [3]));
    fit.add('module', T(10, 7, { 1001: 10 }, [3]), { online: false });
    expect(fit.attr(fit.ship, 1000)).toBeCloseTo(110);
  });

  it('applies ship bonuses to modules that need a skill', () => {
    const d = data([eff(4, 0, [{ func: 'LocationRequiredSkillModifier', domain: 'shipID', modifiedAttributeID: 51, modifyingAttributeID: 1001, operation: 6, skillTypeID: 3300 }])]);
    const fit = new Fit(d, char, T(587, 6, { 1001: -10 }, [4]));
    const gun = fit.add('module', T(20, 7, { 51: 3000, 182: 3300 }));
    const other = fit.add('module', T(21, 7, { 51: 3000, 182: 9999 }));
    expect(fit.attr(gun, 51)).toBeCloseTo(2700);
    expect(fit.attr(other, 51)).toBe(3000);
  });

  it('moves the ship with a microwarpdrive', () => {
    const fit = new Fit(data([]), char, T(587, 6, { 4: 1_000_000, 37: 400, 552: 35 }));
    fit.add('module', T(434, 7, { 20: 500, 567: 1_500_000, 796: 500_000, 554: 500 }, [6730]));
    expect(fit.attr(fit.ship, 4)).toBe(1_500_000);
    expect(fit.attr(fit.ship, 37)).toBeCloseTo(400 * (1 + 500 * 1_500_000 / 1_500_000 / 100));
    expect(fit.attr(fit.ship, 552)).toBeCloseTo(35 * 6);
  });

  it('applies overload effects only when a module is overheated', () => {
    const d = data([eff(5, 5, [{ func: 'ItemModifier', domain: 'itemID', modifiedAttributeID: 20, modifyingAttributeID: 1201, operation: 6 }])]);
    const fit = new Fit(d, char, T(587, 6, {}));
    const hot = fit.add('module', T(434, 7, { 20: 500, 1201: 50 }, [5]), { overheated: true });
    const cold = fit.add('module', T(434, 7, { 20: 500, 1201: 50 }, [5]));
    expect(fit.attr(hot, 20)).toBeCloseTo(750);
    expect(fit.attr(cold, 20)).toBe(500);
  });

  it('applies fleet buffs to the ship and to modules by group or skill', () => {
    const fit = new Fit(data([]), char, T(587, 6, { 1000: 100 }));
    const gun = fit.add('module', T(20, 7, { 51: 3000, 182: 3300 }, [], 55));
    fit.addBuff({ id: 1, aggregate: 'max', operation: 6, item: [1000], location: [], locationGroup: [{ attr: 51, groupId: 55 }], locationSkill: [] }, 20);
    fit.addBuff({ id: 2, aggregate: 'min', operation: 6, item: [], location: [], locationGroup: [], locationSkill: [{ attr: 54, skillId: 3300 }] }, -10);
    expect(fit.attr(fit.ship, 1000)).toBeCloseTo(120);
    expect(fit.attr(gun, 51)).toBeCloseTo(3600);
  });

  it('ranks bonuses and penalties separately when penalizing', () => {
    expect(penalized([1.1])).toBeCloseTo(1.1);
    expect(penalized([0.9, 1.1])).toBeCloseTo(0.99);
  });
});

describe('capacitorStability', () => {
  it('is stable with no use, or settles above a quarter', () => {
    expect(capacitorStability(1000, 100, 0)).toEqual({ stable: true, stablePercent: 100, lastsSeconds: null });
    const s = capacitorStability(1000, 100, 10); // peak recharge is 25/s
    expect(s.stable).toBe(true);
    expect(s.stablePercent!).toBeGreaterThan(25);
  });
  it('runs dry when use beats the peak recharge', () => {
    const s = capacitorStability(1000, 100, 50);
    expect(s.stable).toBe(false);
    expect(s.lastsSeconds!).toBeGreaterThan(20);
    expect(s.lastsSeconds!).toBeLessThan(60);
  });
});
