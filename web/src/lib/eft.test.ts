import { describe, it, expect } from 'vitest';
import { eftWithVersion } from './eft';

describe('eftWithVersion', () => {
  it('names the fit with its version in the header, keeping the rest', () => {
    expect(eftWithVersion('[Huginn, GSF Standard v100.0]\nDamage Control II', 'Huggin', 3)).toBe('[Huginn, Huggin v3]\nDamage Control II');
    expect(eftWithVersion('[Rifter, x]', 'Fleet Rifter', 1)).toBe('[Rifter, Fleet Rifter v1]');
  });
  it('leaves text without an EFT header alone', () => {
    expect(eftWithVersion('Damage Control II', 'F', 2)).toBe('Damage Control II');
  });
});
