import { db } from '../db.js';
import { config } from '../config.js';
import { decryptToken, encryptToken } from './tokenCrypto.js';
import { scopesFromAccessToken } from './scopes.js';

const EVE_TOKEN_URL = 'https://login.eveonline.com/v2/oauth/token';

export class ScopeMissingError extends Error {
  constructor(readonly missing: string[]) {
    super(`ESI scope not granted: ${missing.join(', ')}`);
    this.name = 'ScopeMissingError';
  }
}

interface TokenRow {
  access_token: string | null;
  refresh_token: string | null;
  token_expires_at: Date | null;
  esi_scopes: string[] | null;
}

/**
 * A usable access token for the user's character, refreshed when it is about
 * to expire. Throws ScopeMissingError before any ESI call when the character
 * never granted a scope the caller needs (ESI errors count against a limit
 * shared by the whole server's IP).
 */
export async function getValidToken(userId: number, required: readonly string[] = []): Promise<string> {
  const { rows } = await db.query<TokenRow>(
    `SELECT access_token, refresh_token, token_expires_at, esi_scopes FROM users WHERE id = $1`, [userId]);
  const row = rows[0];
  if (!row?.refresh_token) throw new Error('No token for user');

  const missing = row.esi_scopes ? required.filter((s) => !row.esi_scopes!.includes(s)) : [];
  if (missing.length) throw new ScopeMissingError(missing);

  if (row.access_token && row.token_expires_at && row.token_expires_at.getTime() - Date.now() > 60_000) {
    return decryptToken(row.access_token);
  }

  const res = await fetch(EVE_TOKEN_URL, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      Authorization: `Basic ${Buffer.from(`${config.eve.clientId}:${config.eve.clientSecret}`).toString('base64')}`,
    },
    body: new URLSearchParams({ grant_type: 'refresh_token', refresh_token: decryptToken(row.refresh_token) }),
    signal: AbortSignal.timeout(15_000),
  });
  if (!res.ok) throw new Error(`Token refresh failed: ${res.status}`);

  const tokens = await res.json() as { access_token: string; refresh_token: string; expires_in: number };
  const scopes = scopesFromAccessToken(tokens.access_token) ?? row.esi_scopes;
  await db.query(
    `UPDATE users SET access_token = $1, refresh_token = $2, token_expires_at = $3, esi_scopes = $4, updated_at = NOW()
     WHERE id = $5`,
    [encryptToken(tokens.access_token), encryptToken(tokens.refresh_token),
     new Date(Date.now() + tokens.expires_in * 1000), scopes, userId],
  );
  return tokens.access_token;
}
