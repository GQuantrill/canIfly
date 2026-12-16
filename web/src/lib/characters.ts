import { api } from '../api/client';

/** Make another character on the account the active one, then reload so every page reads its skills. */
export async function switchCharacter(characterId: number): Promise<void> {
  await api('/auth/switch-character', { method: 'POST', body: JSON.stringify({ characterId }) });
  window.location.reload();
}

export const portrait = (characterId: number, size = 64) =>
  `https://images.evetech.net/characters/${characterId}/portrait?size=${size}`;
