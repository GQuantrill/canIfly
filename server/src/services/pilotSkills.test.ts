import { describe, it, expect } from 'vitest';
import { parseSkills, parseAttributes, parseQueue } from './pilotSkills.js';

describe('ESI parsers', () => {
  it('reads skills and drops malformed entries', () => {
    const r = parseSkills({ total_sp: 5000000, skills: [
      { skill_id: 3300, active_skill_level: 4, trained_skill_level: 5, skillpoints_in_skill: 256000 },
      { skill_id: 3301, active_skill_level: 9, trained_skill_level: 1, skillpoints_in_skill: 1 },
      { skill_id: 'x' }, null,
    ] });
    expect(r.totalSp).toBe(5000000);
    expect([...r.skills]).toEqual([[3300, { active: 4, trained: 5, sp: 256000 }]]);
    expect(parseSkills(null).skills.size).toBe(0);
  });

  it('reads attributes, defaulting bad values', () => {
    expect(parseAttributes({ charisma: 20, intelligence: 'x', memory: 21, perception: 27, willpower: 500 }))
      .toEqual({ charisma: 20, intelligence: 17, memory: 21, perception: 27, willpower: 17 });
  });

  it('orders the queue by position and keeps valid dates only', () => {
    expect(parseQueue([
      { skill_id: 2, finished_level: 3, queue_position: 1, finish_date: '2027-01-02T00:00:00Z' },
      { skill_id: 1, finished_level: 5, queue_position: 0, finish_date: 'soon' },
      { skill_id: 3, finished_level: 7, queue_position: 2 },
    ])).toEqual([{ skillId: 1, level: 5, finish: null }, { skillId: 2, level: 3, finish: '2027-01-02T00:00:00Z' }]);
    expect(parseQueue({})).toEqual([]);
  });
});
