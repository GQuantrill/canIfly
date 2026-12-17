import { describe, it, expect } from 'vitest';
import { anyCanFly } from './characters';

describe('anyCanFly', () => {
  const badge = (status: string) => ({ status, minTrainSeconds: 0, recommendedTrainSeconds: 0, minNeedsOmega: false, clone: 'omega' });
  const ch = (id: number, active: boolean, error: string | null, fits: Record<number, unknown>) =>
    ({ characterId: id, name: `C${id}`, active, error, fits });
  it('counts a fit any readable character can fly, active or not', () => {
    const check = { fits: { 1: badge('missing') }, fetchedAt: 'x', error: null,
      characters: [ch(1, true, null, { 1: badge('missing'), 2: badge('missing') }), ch(2, false, null, { 1: badge('can_fly'), 2: badge('min_only') })] };
    expect(anyCanFly(check as never, 1)).toBe(true);
    expect(anyCanFly(check as never, 2)).toBe(false);
    // The active token is dead: the alt still counts.
    const dead = { fits: {}, fetchedAt: null, error: 'relogin_needed', characters: [ch(1, true, 'relogin_needed', {}), ch(2, false, null, { 1: badge('can_fly') })] };
    expect(anyCanFly(dead as never, 1)).toBe(true);
    // Nothing readable: unknown.
    expect(anyCanFly({ fits: {}, fetchedAt: null, error: 'esi_busy', characters: [ch(1, true, 'esi_busy', {})] } as never, 1)).toBeNull();
    expect(anyCanFly(null, 1)).toBeNull();
  });
});
