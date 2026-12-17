import { apiUrl } from '../api/client';

export const FITTINGS_SCOPE = 'esi-fittings.write_fittings.v1';
const KEY = 'canifly.saveFittings';

/**
 * A sign-in replaces the permissions EVE granted, so once a pilot has let
 * canIfly save fittings, this browser keeps asking for it at sign-in.
 */
export function rememberFittingsGrant(scopes: string[] | null | undefined): void {
  try {
    if (scopes?.includes(FITTINGS_SCOPE)) localStorage.setItem(KEY, '1');
  } catch {
    // Storage blocked: the pilot grants it again when they next save a fit.
  }
}

function wantsFittings(): boolean {
  try { return localStorage.getItem(KEY) === '1'; } catch { return false; }
}

/** A sign-in address (/auth/login, /auth/add-character) that keeps the fittings permission if granted before. */
export const signInUrl = (path: '/auth/login' | '/auth/add-character') => apiUrl(wantsFittings() ? `${path}?fittings=1` : path);

/** EVE SSO asking for the fittings permission, back to this fit page after. */
export const grantFittingsUrl = (fitId: number) => apiUrl(`/auth/grant-fittings?returnTo=${encodeURIComponent(`/fits/${fitId}`)}`);
