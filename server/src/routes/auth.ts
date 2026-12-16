import { Router, type Request, type Response } from 'express';
import { randomBytes } from 'node:crypto';
import { db } from '../db.js';
import { config } from '../config.js';
import { encryptToken } from '../utils/tokenCrypto.js';
import { verifyEveAccessToken } from '../utils/eveJwt.js';
import { esiFetch, ESI_BASE, EsiBackoffError } from '../utils/esi.js';
import { AFFILIATION_MAX_AGE_MS, refreshAffiliationIfStale } from '../services/affiliation.js';
import { LOGIN_SCOPES, scopesFromAccessToken } from '../utils/scopes.js';
import { createLogger } from '../utils/logger.js';
import { isLoginPermitted, managedOrgs } from '../services/access.js';

const log = createLogger('auth');

export const authRouter = Router();

const EVE_AUTH_URL  = 'https://login.eveonline.com/v2/oauth/authorize';
const EVE_TOKEN_URL = 'https://login.eveonline.com/v2/oauth/token';

const saveSession = (req: Request) =>
  new Promise<void>((resolve, reject) => req.session.save((err) => (err ? reject(err) : resolve())));

// GET /auth/login: send the pilot to EVE SSO with a fresh CSRF state.
authRouter.get('/login', (req, res) => {
  const state = randomBytes(32).toString('hex');
  req.session.oauthState = state;
  const params = new URLSearchParams({
    response_type: 'code',
    redirect_uri:  config.eve.callbackUrl,
    client_id:     config.eve.clientId,
    scope:         LOGIN_SCOPES.join(' '),
    state,
  });
  req.session.save((err) => {
    if (err) { res.status(500).json({ error: 'Session error' }); return; }
    res.redirect(`${EVE_AUTH_URL}?${params}`);
  });
});

// GET /auth/callback: EVE SSO returns here.
authRouter.get('/callback', async (req: Request, res: Response) => {
  const { code, state } = req.query as Record<string, string | undefined>;
  const expected = req.session.oauthState;
  if (!code || !state || !expected || state !== expected) {
    res.status(400).json({ error: 'Invalid OAuth state' });
    return;
  }
  delete req.session.oauthState;
  const fail = (reason: string) => res.redirect(`${config.frontendUrl}/?error=${reason}`);

  try {
    const tokenRes = await fetch(EVE_TOKEN_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        Authorization: `Basic ${Buffer.from(`${config.eve.clientId}:${config.eve.clientSecret}`).toString('base64')}`,
      },
      body: new URLSearchParams({ grant_type: 'authorization_code', code, redirect_uri: config.eve.callbackUrl }),
      signal: AbortSignal.timeout(15_000),
    });
    if (!tokenRes.ok) {
      log.error(`token exchange failed: ${tokenRes.status}`);
      fail('sso_failed');
      return;
    }
    const tokens = await tokenRes.json() as { access_token: string; refresh_token: string; expires_in: number };

    // Who the token names, once CCP's signature, issuer, audience and expiry check out.
    let claims: { sub: string; name: string };
    try { claims = await verifyEveAccessToken(tokens.access_token, config.eve.clientId); }
    catch (err) {
      log.error('SSO token failed verification:', err);
      fail('sso_failed');
      return;
    }
    const characterId = parseInt(claims.sub.split(':')[2], 10);

    // Current corp and alliance, from public ESI. Needed for the login gate
    // and for which doctrines the pilot sees, so a failure here is a failed login.
    const charRes = await esiFetch(`${ESI_BASE}/latest/characters/${characterId}/`);
    if (!charRes.ok) {
      log.error(`ESI character lookup failed: ${charRes.status}`);
      fail('esi_unavailable');
      return;
    }
    const ch = await charRes.json() as { corporation_id: number; alliance_id?: number };
    const pilot = { characterId, corpId: ch.corporation_id, allianceId: ch.alliance_id ?? null };

    if (!isLoginPermitted(pilot)) {
      fail('not_permitted');
      return;
    }

    const isAdminChar = config.adminCharId != null && characterId === config.adminCharId;
    const { rows } = await db.query<{ id: number; blocked: boolean }>(
      `INSERT INTO users (character_id, character_name, corp_id, alliance_id, access_token, refresh_token,
                          token_expires_at, esi_scopes, site_admin, last_login_at, affiliation_checked_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, NOW(), NOW())
       ON CONFLICT (character_id) DO UPDATE SET
         character_name   = EXCLUDED.character_name,
         corp_id          = EXCLUDED.corp_id,
         alliance_id      = EXCLUDED.alliance_id,
         access_token     = EXCLUDED.access_token,
         refresh_token    = EXCLUDED.refresh_token,
         token_expires_at = EXCLUDED.token_expires_at,
         esi_scopes       = COALESCE(EXCLUDED.esi_scopes, users.esi_scopes),
         site_admin       = users.site_admin OR EXCLUDED.site_admin,
         last_login_at    = NOW(),
         affiliation_checked_at = NOW(),
         updated_at       = NOW()
       RETURNING id, blocked`,
      [characterId, claims.name, pilot.corpId, pilot.allianceId,
       encryptToken(tokens.access_token), encryptToken(tokens.refresh_token),
       new Date(Date.now() + tokens.expires_in * 1000), scopesFromAccessToken(tokens.access_token), isAdminChar],
    );
    // ADMIN_CHAR_ID can't be locked out, so the install always has an admin.
    if (rows[0].blocked && !isAdminChar) {
      fail('blocked');
      return;
    }

    // Fresh session id before storing who this is (session fixation).
    await new Promise<void>((resolve, reject) => req.session.regenerate((err) => (err ? reject(err) : resolve())));
    req.session.userId        = rows[0].id;
    req.session.characterId   = characterId;
    req.session.characterName = claims.name;
    req.session.corpId        = pilot.corpId;
    req.session.allianceId    = pilot.allianceId;
    await saveSession(req);
    res.redirect(`${config.frontendUrl}/`);
  } catch (err) {
    log.error('callback error:', err);
    fail(err instanceof EsiBackoffError ? 'esi_unavailable' : 'sso_failed');
  }
});

// POST /auth/logout
authRouter.post('/logout', (req, res) => {
  req.session.destroy(() => {
    res.clearCookie('connect.sid', { path: '/', httpOnly: true, sameSite: 'lax', secure: config.frontendIsHttps });
    res.json({ ok: true });
  });
});

// GET /auth/me: the signed-in pilot, or { user: null }. Read from the database
// each time, so a block or an admin change shows up on the next page load.
authRouter.get('/me', async (req, res) => {
  if (!req.session.userId) { res.json({ user: null }); return; }
  const { rows } = await db.query<{
    character_id: string; character_name: string; corp_id: string | null; alliance_id: string | null;
    site_admin: boolean; blocked: boolean; esi_scopes: string[] | null; affiliation_checked_at: Date | null;
  }>(
    `SELECT character_id, character_name, corp_id, alliance_id, site_admin, blocked, esi_scopes, affiliation_checked_at
       FROM users WHERE id = $1`, [req.session.userId]);
  let u = rows[0];
  if (u) {
    // Keep corp/alliance current (they decide access); re-read if refreshed.
    const before = u.affiliation_checked_at;
    await refreshAffiliationIfStale(req.session.userId, Number(u.character_id), before);
    if (!before || Date.now() - before.getTime() >= AFFILIATION_MAX_AGE_MS) {
      const again = await db.query<typeof u>(
        `SELECT character_id, character_name, corp_id, alliance_id, site_admin, blocked, esi_scopes, affiliation_checked_at
           FROM users WHERE id = $1`, [req.session.userId]);
      u = again.rows[0] ?? u;
    }
  }
  if (!u || (u.blocked && Number(u.character_id) !== config.adminCharId)) {
    req.session.destroy(() => res.json({ user: null }));
    return;
  }
  const pilot = {
    characterId: Number(u.character_id),
    corpId:      u.corp_id != null ? Number(u.corp_id) : null,
    allianceId:  u.alliance_id != null ? Number(u.alliance_id) : null,
  };
  // Left the allowed corp/alliance of a single-org install: signed out.
  if (!isLoginPermitted(pilot)) {
    req.session.destroy(() => res.json({ user: null }));
    return;
  }
  res.json({
    user: {
      id:            req.session.userId,
      characterId:   pilot.characterId,
      characterName: u.character_name,
      corpId:        pilot.corpId,
      allianceId:    pilot.allianceId,
      siteAdmin:     u.site_admin,
      managedOrgs:   await managedOrgs(pilot),
      scopes:        u.esi_scopes,
    },
  });
});
