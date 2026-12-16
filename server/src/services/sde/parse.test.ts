import { describe, it, expect } from 'vitest';
import {
  parseCategory, parseGroup, parseType, parseTypeDogma, parseBuildFromUrl, parseSdeInfo,
} from './parse.js';

const dogma = (typeId: number, attrs: [number, number][]) =>
  JSON.stringify({ _key: typeId, dogmaAttributes: attrs.map(([attributeID, value]) => ({ attributeID, value })) });

describe('parseType', () => {
  it('reads the English name, group, published and meta group', () => {
    const line = '{"_key": 587, "groupID": 25, "metaGroupID": 1, "name": {"de": "Rifter", "en": "Rifter "}, "published": true}';
    expect(parseType(line)).toEqual({ id: 587, groupId: 25, name: 'Rifter', published: true, metaGroupId: 1 });
  });

  it('defaults published to false and meta group to null', () => {
    expect(parseType('{"_key": 1, "groupID": 2, "name": {"en": "X"}}'))
      .toEqual({ id: 1, groupId: 2, name: 'X', published: false, metaGroupId: null });
  });

  it('rejects broken or incomplete lines', () => {
    expect(parseType('not json')).toBeNull();
    expect(parseType('[1,2]')).toBeNull();
    expect(parseType('{"_key": 1, "name": {"en": "X"}}')).toBeNull();          // no group
    expect(parseType('{"_key": 1, "groupID": 2, "name": {"de": "X"}}')).toBeNull(); // no English
    expect(parseType('{"_key": 1, "groupID": 2, "name": {"en": "  "}}')).toBeNull();
    expect(parseType('{"_key": -1, "groupID": 2, "name": {"en": "X"}}')).toBeNull();
  });
});

describe('parseCategory / parseGroup', () => {
  it('accepts id 0 (the #System rows)', () => {
    expect(parseCategory('{"_key": 0, "name": {"en": "#System"}, "published": false}'))
      .toEqual({ id: 0, name: '#System', published: false });
    expect(parseGroup('{"_key": 25, "categoryID": 6, "name": {"en": "Frigate"}, "published": true}'))
      .toEqual({ id: 25, categoryId: 6, name: 'Frigate', published: true });
  });
});

describe('parseTypeDogma', () => {
  it('pairs each requiredSkill with its level, including the out-of-order 5 and 6', () => {
    const d = parseTypeDogma(dogma(100, [
      [182, 3329], [277, 1],
      [1289, 3300], [1287, 4], // requiredSkill5 / level
      [1290, 3301], [1288, 5], // requiredSkill6 / level
      [9, 350],
    ]));
    expect(d?.requirements).toEqual(expect.arrayContaining([
      { skillId: 3329, level: 1 }, { skillId: 3300, level: 4 }, { skillId: 3301, level: 5 },
    ]));
    expect(d?.requirements).toHaveLength(3);
    expect(d?.rank).toBeNull();
  });

  it('reads rank and attributes for a skill', () => {
    const d = parseTypeDogma(dogma(3300, [[180, 167], [181, 168], [275, 1]]));
    expect(d).toEqual({ typeId: 3300, requirements: [], rank: 1, primaryAttribute: 167, secondaryAttribute: 168 });
  });

  it('keeps the higher level when a skill appears twice, and drops bad levels', () => {
    const d = parseTypeDogma(dogma(1, [[182, 10], [277, 2], [183, 10], [278, 4], [184, 11], [279, 0], [1285, 12], [1286, 9]]));
    expect(d?.requirements).toEqual([{ skillId: 10, level: 4 }]);
  });

  it('ignores a skill with no level, and returns null with nothing useful', () => {
    expect(parseTypeDogma(dogma(1, [[182, 10]]))).toBeNull();
    expect(parseTypeDogma(dogma(1, [[9, 350]]))).toBeNull();
    expect(parseTypeDogma('{"_key": 1}')).toBeNull();
    expect(parseTypeDogma('garbage')).toBeNull();
  });
});

describe('build number', () => {
  it('reads it from the redirect URL and from _sde.jsonl', () => {
    expect(parseBuildFromUrl('https://developers.eveonline.com/static-data/tranquility/eve-online-static-data-3851707-jsonl.zip'))
      .toBe('3851707');
    expect(parseBuildFromUrl('https://example.com/other.zip')).toBeNull();
    expect(parseSdeInfo('{"_key": "sde", "buildNumber": 3851707, "releaseDate": "2026-12-16T11:08:33Z"}')).toBe('3851707');
    expect(parseSdeInfo('{"_key": "other"}')).toBeNull();
  });
});
