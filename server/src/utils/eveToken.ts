import { db } from '../db.js';
import { config } from '../config.js';
import { decryptToken, encryptToken } from './tokenCrypto.js';
import { createLogger } from './logger.js';
import { scopesFromAccessToken } from './scopes.js';

const log = createLogger('token');

const EVE_TOKEN_URL = 'https://login.eveonline.com/v2/oauth/token';

export class ScopeMissingError extends Error {
  constructor(readonly missing: string[]) {
    super(`ESI scope not granted: ${missing.join(', ')}`);
    this.name = 'ScopeMissingError';
  }
}

// The stored login can't produce a token (none stored, or EVE refused the
// refresh: revoked in the account, or the app's secret changed). The pilot
// must log in again. Other refresh failures (EVE down) stay plain Errors.
export class TokenInvalidError extends Error {
  constructor(reason: string) {
    super(`EVE token unusable: ${reason}`);
    this.name = 'TokenInvalidError';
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
  if (!row?.refresh_token) throw new TokenInvalidError('no token stored');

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
  if (res.status === 400 || res.status === 401) {
    // invalid_grant: EVE revoked the token (character sold or transferred, or
    // the player revoked the app). Forget it, so the character no longer grants
    // access until it signs in again. Only if it is still the token we sent:
    // a concurrent refresh may already have stored a new one. A 401 (our own
    // client credentials refused) is not the pilot's fault and clears nothing.
    let body: { error?: unknown } = {};
    try { body = await res.json() as { error?: unknown }; } catch { /* not JSON */ }
    if (res.status === 400 && body.error === 'invalid_grant') {
      log.info(`EVE revoked the token of user ${userId}: cleared, it must sign in again`);
      await db.query(
        `UPDATE users SET access_token = NULL, refresh_token = NULL, token_expires_at = NULL,
                          token_revoked_at = NOW(), updated_at = NOW()
          WHERE id = $1 AND refresh_token = $2`, [userId, row.refresh_token]);
    }
    throw new TokenInvalidError(`refresh refused (${res.status})`);
  }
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
