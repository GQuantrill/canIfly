import { describe, it, expect } from 'vitest';
import { mergeSkillLevels, type LevelRow } from './doctrines.js';

const row = (skillId: number, required: number, min: number, recommended: number | null = null): LevelRow =>
  ({ skillId, required, min, recommended });

describe('mergeSkillLevels', () => {
  it('starts from the computed levels', () => {
    expect(mergeSkillLevels([], new Map([[2, 3], [1, 1]]))).toEqual([row(1, 1, 1), row(2, 3, 3)]);
  });

  it('follows the requirement when the manager never raised the minimum', () => {
    expect(mergeSkillLevels([row(1, 3, 3)], new Map([[1, 2]]))).toEqual([row(1, 2, 2)]);
    expect(mergeSkillLevels([row(1, 3, 3)], new Map([[1, 4]]))).toEqual([row(1, 4, 4)]);
  });

  it('keeps a raised minimum, lifted if the new requirement is higher', () => {
    expect(mergeSkillLevels([row(1, 2, 4)], new Map([[1, 1]]))).toEqual([row(1, 1, 4)]);
    expect(mergeSkillLevels([row(1, 2, 4)], new Map([[1, 5]]))).toEqual([row(1, 5, 5)]);
  });

  it('keeps hand-added skills and recommendations', () => {
    expect(mergeSkillLevels([row(9, 0, 3), row(8, 0, 0, 4)], new Map())).toEqual([row(8, 0, 0, 4), row(9, 0, 3)]);
    expect(mergeSkillLevels([row(1, 2, 2, 5)], new Map([[1, 3]]))).toEqual([row(1, 3, 3, 5)]);
  });

  it('drops a recommendation that falls below the new minimum', () => {
    expect(mergeSkillLevels([row(1, 2, 2, 3)], new Map([[1, 4]]))).toEqual([row(1, 4, 4)]);
  });

  it('drops skills no longer required and never touched', () => {
    expect(mergeSkillLevels([row(1, 2, 2), row(2, 1, 1)], new Map([[2, 1]]))).toEqual([row(2, 1, 1)]);
  });
});
