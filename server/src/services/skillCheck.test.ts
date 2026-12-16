import { describe, it, expect } from 'vitest';
import { checkFit, detectClone, skillPlan, withPrerequisites, spForLevel, spPerMinute, type Attributes, type Gap, type PilotSkill, type SkillInfo } from './skillCheck.js';

const attrs: Attributes = { charisma: 17, intelligence: 20, memory: 20, perception: 27, willpower: 21 };
const PER = 167, WIL = 168;

describe('spForLevel / spPerMinute', () => {
  it('matches CCP\'s skill point table', () => {
    expect([0, 1, 2, 3, 4, 5].map((l) => spForLevel(1, l))).toEqual([0, 250, 1415, 8000, 45255, 256000]);
    expect(spForLevel(5, 5)).toBe(1_280_000);
    expect(spForLevel(1, 9)).toBe(256000);
  });

  it('is primary plus half the secondary', () => {
    expect(spPerMinute(attrs, PER, WIL)).toBe(37.5);
    expect(spPerMinute(attrs, null, null)).toBe(0);
  });
});

describe('checkFit', () => {
  const info = new Map<number, SkillInfo>([[1, { rank: 1, primary: PER, secondary: WIL }], [2, { rank: 2, primary: PER, secondary: WIL }]]);
  const pilot = (entries: [number, PilotSkill][]) => new Map(entries);

  it('can fly when every recommended level is met', () => {
    const r = checkFit([{ skillId: 1, min: 3, recommended: 4 }], pilot([[1, { active: 4, trained: 4, sp: 45255 }]]), info, attrs);
    expect(r).toMatchObject({ status: 'can_fly', minTrainSeconds: 0, recommendedTrainSeconds: 0 });
  });

  it('is min_only when minimums are met but not recommendations', () => {
    const r = checkFit([{ skillId: 1, min: 3, recommended: 4 }], pilot([[1, { active: 3, trained: 3, sp: 8000 }]]), info, attrs);
    expect(r.status).toBe('min_only');
    expect(r.missingMin).toEqual([]);
    // (45255 - 8000) SP at 37.5 SP/min
    expect(r.missingRecommended[0]).toMatchObject({ skillId: 1, have: 3, need: 4, injected: true, trainSeconds: Math.ceil((37255 / 37.5) * 60) });
  });

  it('counts part-trained SP and uninjected skills, and adds min gaps into the recommended total', () => {
    const r = checkFit(
      [{ skillId: 1, min: 2, recommended: null }, { skillId: 2, min: 1, recommended: 3 }],
      pilot([[1, { active: 1, trained: 1, sp: 1000 }]]), info, attrs);
    expect(r.status).toBe('missing');
    expect(r.missingMin.map((g) => [g.skillId, g.injected, g.trainSeconds])).toEqual([
      [1, true, Math.ceil((415 / 37.5) * 60)],
      [2, false, Math.ceil((500 / 37.5) * 60)],
    ]);
    expect(r.missingRecommended.map((g) => [g.skillId, g.need])).toEqual([[1, 2], [2, 3]]);
    expect(r.recommendedTrainSeconds).toBe(Math.ceil((415 / 37.5) * 60) + Math.ceil((16000 / 37.5) * 60));
  });

  it('uses the active level, so an alpha-capped skill is missing', () => {
    const r = checkFit([{ skillId: 1, min: 5, recommended: null }], pilot([[1, { active: 4, trained: 5, sp: 256000 }]]), info, attrs);
    expect(r.status).toBe('missing');
    expect(r.missingMin[0]).toMatchObject({ have: 4, trainSeconds: 0 });
  });

  it('reports when the queue reaches the needed level', () => {
    const r = checkFit([{ skillId: 1, min: 3, recommended: null }], new Map(), info, attrs, [
      { skillId: 1, level: 2, finish: '2027-01-01T00:00:00Z' }, { skillId: 1, level: 3, finish: '2027-01-02T00:00:00Z' },
    ]);
    expect(r.missingMin[0].queuedFinish).toBe('2027-01-02T00:00:00Z');
  });

  it('handles a recommendation-only skill and no requirements at all', () => {
    expect(checkFit([{ skillId: 1, min: 0, recommended: 2 }], new Map(), info, attrs).status).toBe('min_only');
    expect(checkFit([], new Map(), info, attrs).status).toBe('can_fly');
  });
});

describe('alpha clones', () => {
  const info = new Map<number, SkillInfo>([[1, { rank: 1, primary: PER, secondary: WIL }]]);
  const caps = new Map([[1, 4]]);

  it('detects the clone state from ESI levels', () => {
    expect(detectClone(new Map([[1, { active: 4, trained: 5, sp: 256000 }]]), caps)).toBe('alpha');
    expect(detectClone(new Map([[1, { active: 5, trained: 5, sp: 256000 }]]), caps)).toBe('omega');
    expect(detectClone(new Map([[9, { active: 1, trained: 1, sp: 250 }]]), caps)).toBe('omega'); // no alpha cap at all
    expect(detectClone(new Map([[1, { active: 3, trained: 3, sp: 8000 }]]), caps)).toBe('unknown');
  });

  it('trains at half speed and flags levels above the alpha cap', () => {
    const r = checkFit([{ skillId: 1, min: 5, recommended: null }], new Map([[1, { active: 3, trained: 3, sp: 8000 }]]),
      info, attrs, [], { alphaCaps: caps, clone: 'alpha' });
    expect(r.minNeedsOmega).toBe(true);
    expect(r.clone).toBe('alpha');
    expect(r.missingMin[0]).toMatchObject({ needsOmega: true, trainSeconds: Math.ceil(((256000 - 8000) / 18.75) * 60) });
    const omega = checkFit([{ skillId: 1, min: 4, recommended: null }], new Map(), info, attrs, [], { alphaCaps: caps, clone: 'omega' });
    expect(omega.minNeedsOmega).toBe(false);
    expect(omega.missingMin[0].needsOmega).toBe(false);
  });
});

describe('skillPlan', () => {
  const gap = (skillId: number, have: number, need: number, trainSeconds = 0): Gap =>
    ({ skillId, have, need, injected: have > 0, trainSeconds, queuedFinish: null, needsOmega: false });
  const plan = (gaps: Gap[], prereqs: [number, [number, number][]][] = []) =>
    skillPlan(gaps, new Map(prereqs.map(([s, ps]) => [s, ps.map(([skillId, level]) => ({ skillId, level }))])))
      .map((p) => `${p.skillId}:${p.level}`);

  it('lists every level from the one trained to the one needed', () => {
    expect(plan([gap(1, 2, 5)])).toEqual(['1:3', '1:4', '1:5']);
  });
  it('puts prerequisites first, at the level they are needed', () => {
    // 20 (Medium Drone Operation) needs 10 (Drones) at 2; the pilot has Drones 1, and the fit wants Drones 5.
    expect(plan([gap(20, 0, 2, 1), gap(10, 1, 5, 99)], [[20, [[10, 2]]]])).toEqual(['10:2', '20:1', '20:2', '10:3', '10:4', '10:5']);
  });
  it('takes prerequisites that are not gaps as trained, and survives a loop in the data', () => {
    expect(plan([gap(1, 0, 1)], [[1, [[99, 5]]]])).toEqual(['1:1']);
    expect(plan([gap(1, 0, 1), gap(2, 0, 1)], [[1, [[2, 1]]], [2, [[1, 1]]]])).toHaveLength(2);
  });
});

describe('withPrerequisites', () => {
  const gap = (skillId: number, have: number, need: number): Gap =>
    ({ skillId, have, need, injected: have > 0, trainSeconds: 5, queuedFinish: null, needsOmega: false });
  const pilot = new Map([[10, { active: 1, trained: 1, sp: 250 }], [11, { active: 5, trained: 5, sp: 256000 }]]);
  it('adds untrained prerequisites, skips trained ones, and raises a gap a prerequisite needs higher', () => {
    const out = withPrerequisites([gap(1, 0, 1), gap(10, 1, 2)], new Map([[10, 4], [11, 3], [12, 1]]), pilot);
    expect(out.map((g) => [g.skillId, g.have, g.need, g.injected])).toEqual([[1, 0, 1, false], [10, 1, 4, true], [12, 0, 1, false]]);
  });
});
