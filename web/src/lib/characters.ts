import { api } from '../api/client';
import type { CharacterBadge, CheckResponse } from '../api/types';

/** Make another character on the account the active one, then reload so every page reads its skills. */
export async function switchCharacter(characterId: number): Promise<void> {
  await api('/auth/switch-character', { method: 'POST', body: JSON.stringify({ characterId }) });
  window.location.reload();
}

export const portrait = (characterId: number, size = 64) =>
  `https://images.evetech.net/characters/${characterId}/portrait?size=${size}`;

/** One fit's badge for each character, from the account-wide check. */
export function badgesFor(check: CheckResponse | null | undefined, fitId: number): CharacterBadge[] {
  return (check?.characters ?? []).map((c) => ({
    characterId: c.characterId, name: c.name, active: c.active, error: c.error, badge: c.fits[fitId] ?? null,
  }));
}

/**
 * Whether any character on the account can fly the fit: true / false, or
 * null when no character's skills could be read. Without per-character
 * results (one character), the active character's badge decides.
 */
export function anyCanFly(check: CheckResponse | null | undefined, fitId: number): boolean | null {
  if (!check) return null;
  const read = check.characters.filter((c) => !c.error);
  if (read.length > 0) return read.some((c) => c.fits[fitId]?.status === 'can_fly');
  if (check.characters.length > 0 || check.error) return null;
  return check.fits[fitId]?.status === 'can_fly';
}
