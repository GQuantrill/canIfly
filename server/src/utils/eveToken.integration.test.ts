import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { ensureIntegrationDb, truncateAll, seedUser } from '../test/integrationDb.js';
import { db } from '../db.js';
import { encryptToken } from './tokenCrypto.js';
import { getValidToken, TokenInvalidError } from './eveToken.js';

const dbReady = await ensureIntegrationDb();

describe.skipIf(!dbReady)('token refresh refused (integration)', () => {
  let user: number;
  beforeEach(async () => {
    await truncateAll();
    user = await seedUser({ characterId: 7001 });
    // Expired, so the next use refreshes.
    await db.query(`UPDATE users SET access_token = $2, refresh_token = $3, token_expires_at = NOW() - interval '1 minute' WHERE id = $1`,
      [user, encryptToken('old-access'), encryptToken('old-refresh')]);
  });
  afterEach(() => { vi.restoreAllMocks(); });

  const refuse = (status: number, body: unknown) => vi.spyOn(globalThis, 'fetch').mockResolvedValue(
    new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } }));
  const stored = async () => (await db.query(`SELECT refresh_token IS NOT NULL AS has FROM users WHERE id = $1`, [user])).rows[0].has;

  it('forgets a token EVE revoked', async () => {
    refuse(400, { error: 'invalid_grant' });
    await expect(getValidToken(user)).rejects.toBeInstanceOf(TokenInvalidError);
    expect(await stored()).toBe(false);
  });

  it('keeps it when our own client is refused, or on another 400', async () => {
    refuse(401, { error: 'invalid_client' });
    await expect(getValidToken(user)).rejects.toBeInstanceOf(TokenInvalidError);
    refuse(400, { error: 'invalid_request' });
    await expect(getValidToken(user)).rejects.toBeInstanceOf(TokenInvalidError);
    expect(await stored()).toBe(true);
  });

  it('keeps a token a concurrent refresh stored meanwhile', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async () => {
      await db.query(`UPDATE users SET refresh_token = $2 WHERE id = $1`, [user, encryptToken('newer-refresh')]);
      return new Response(JSON.stringify({ error: 'invalid_grant' }), { status: 400 });
    });
    await expect(getValidToken(user)).rejects.toBeInstanceOf(TokenInvalidError);
    expect(await stored()).toBe(true);
  });
});
