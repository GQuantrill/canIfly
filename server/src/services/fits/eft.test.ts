import { describe, it, expect } from 'vitest';
import { parseEft, EftError, MAX_EFT_CHARS, MAX_FITTED_COPIES, moduleKeys } from './eft.js';

const fit = `[Rifter, Fleet Rifter, v2]
Damage Control II
Gyrostabilizer II [1]
[Empty Low slot]

5MN Microwarpdrive II
Small Shield Booster II /OFFLINE

200mm AutoCannon II, Republic Fleet EMP S
200mm AutoCannon II, Republic Fleet EMP S

Small Projectile Burst Aerator I


Warrior II x3

Hail S x1000
Exotic Dancers, Male x2

[1] Gyrostabilizer II
  Unstable Gyrostabilizer Mutaplasmid
  damageMultiplier 1.12
`;

describe('parseEft', () => {
  it('reads header, sections, quantities, offline and skips empty slots and mutations', () => {
    const p = parseEft(fit);
    expect(p.shipName).toBe('Rifter');
    expect(p.fitName).toBe('Fleet Rifter, v2'); // splits on the FIRST comma
    expect(p.problems).toEqual([]);
    expect(p.lines.map((l) => [l.section, l.name, l.qty, l.offline])).toEqual([
      [0, 'Damage Control II', 1, false],
      [0, 'Gyrostabilizer II', 1, false],
      [1, '5MN Microwarpdrive II', 1, false],
      [1, 'Small Shield Booster II', 1, true],
      [2, '200mm AutoCannon II, Republic Fleet EMP S', 1, false],
      [2, '200mm AutoCannon II, Republic Fleet EMP S', 1, false],
      [3, 'Small Projectile Burst Aerator I', 1, false],
      [4, 'Warrior II', 3, false],
      [5, 'Hail S', 1000, false],
      [5, 'Exotic Dancers, Male', 2, false],
    ]);
    expect(p.lines[0].lineNo).toBe(2);
  });

  it('handles CRLF, a BOM, leading blank lines and a header with no fit name', () => {
    const p = parseEft('﻿\r\n\r\n[Rifter]\r\nDamage Control II\r\n');
    expect(p).toMatchObject({ shipName: 'Rifter', fitName: '', lines: [{ name: 'Damage Control II', lineNo: 4 }] });
  });

  it('rejects empty, oversized and header-less input', () => {
    const code = (t: string) => { try { parseEft(t); return 'ok'; } catch (e) { return (e as EftError).code; } };
    expect(code('')).toBe('empty');
    expect(code('   \n ')).toBe('empty');
    expect(code('Damage Control II')).toBe('no_header');
    expect(code('[]')).toBe('no_header');
    expect(code('[, name]')).toBe('no_header');
    expect(code('[Rifter, x]\n' + 'a'.repeat(MAX_EFT_CHARS))).toBe('too_large');
    expect(code('[Rifter, x]' + '\n'.repeat(600))).toBe('too_large');
  });

  it('reports bad lines instead of dropping them silently', () => {
    const p = parseEft(`[Rifter, x]\n${'a'.repeat(500)}\n[Punisher, second fit]\nHail S x0\nHail S x99999999999`);
    expect(p.problems.map((x) => x.reason)).toEqual(['too_long', 'bad_header', 'bad_quantity', 'bad_quantity']);
    expect(p.lines).toEqual([]);
  });

  it('only treats a trailing xN token as a quantity', () => {
    const p = parseEft('[Rifter, x]\nHail S x\nTwo x Four\nHail S X5');
    expect(p.lines.map((l) => [l.name, l.qty, l.stacked])).toEqual([['Hail S x', 1, false], ['Two x Four', 1, false], ['Hail S', 5, true]]);
  });

  it('is fast on hostile input', () => {
    const t0 = performance.now();
    parseEft('[Rifter, x]\n' + Array.from({ length: 49 }, () => '[1'.repeat(150) + ' x'.repeat(40)).join('\n'));
    expect(performance.now() - t0).toBeLessThan(200);
  });
});

describe('moduleKeys', () => {
  it('names each fitted copy "<line>.<copy>", capped', () => {
    expect(moduleKeys({ lineNo: 4, qty: 3 })).toEqual(['4.0', '4.1', '4.2']);
    expect(moduleKeys({ lineNo: 2, qty: 1000 })).toHaveLength(MAX_FITTED_COPIES);
  });
});
