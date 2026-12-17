import { Router, type Request, type Response } from 'express';
import { randomBytes } from 'node:crypto';
import { db } from '../db.js';
import { config } from '../config.js';
import { encryptToken } from '../utils/tokenCrypto.js';
import { verifyEveAccessToken } from '../utils/eveJwt.js';
import { esiFetch, ESI_BASE, EsiBackoffError } from '../utils/esi.js';
import { LOGIN_SCOPES, SCOPE, scopesFromAccessToken } from '../utils/scopes.js';
import { createLogger } from '../utils/logger.js';
import { chooseAccount, endSessions, isLoginPermitted, sessionAccount, MAX_CHARACTERS, type AccountContext } from '../services/access.js';
import { withTx } from '../services/doctrines.js';

const log = createLogger('auth');

export const authRouter = Router();

const EVE_AUTH_URL  = 'https://login.eveonline.com/v2/oauth/authorize';
const EVE_TOKEN_URL = 'https://login.eveonline.com/v2/oauth/token';

const saveSession = (req: Request) =>
  new Promise<void>((resolve, reject) => req.session.save((err) => (err ? reject(err) : resolve())));

/** The signed-in account, or null (signed out, blocked, or no longer allowed). */
async function signedIn(req: Request): Promise<AccountContext | null> {
  const ctx = await sessionAccount(req);
  return typeof ctx === 'object' ? ctx : null;
}

// The scopes for this sign-in: the login scopes, plus writing fittings when
// the install allows it and the pilot asked (granting it, or a browser that
// has granted it before: a sign-in replaces the scopes granted, so it must ask
// again or lose it). Only ever this known scope; nothing from the request.
function ssoScopes(withFittings: boolean): string[] {
  return withFittings && config.saveFittings ? [...LOGIN_SCOPES, SCOPE.writeFittings] : [...LOGIN_SCOPES];
}

function toSso(req: Request, res: Response, withFittings = false) {
  const state = randomBytes(32).toString('hex');
  req.session.oauthState = state;
  const params = new URLSearchParams({
    response_type: 'code',
    redirect_uri:  config.eve.callbackUrl,
    client_id:     config.eve.clientId,
    scope:         ssoScopes(withFittings).join(' '),
    state,
  });
  req.session.save((err) => {
    if (err) { res.status(500).json({ error: 'Session error' }); return; }
    res.redirect(`${EVE_AUTH_URL}?${params}`);
  });
}

// GET /auth/login: send the pilot to EVE SSO with a fresh CSRF state.
authRouter.get('/login', (req, res) => {
  // A plain login never carries an add-character request from an old session.
  delete req.session.addToAccount;
  delete req.session.returnTo;
  toSso(req, res, req.query.fittings === '1');
});

// GET /auth/add-character: sign in with another character to add it to this
// account. The account is read from the database, not taken from the request.
authRouter.get('/add-character', async (req, res) => {
  const ctx = await signedIn(req);
  if (!ctx) { res.redirect(`${config.frontendUrl}/`); return; }
  req.session.addToAccount = ctx.accountId;
  delete req.session.returnTo;
  toSso(req, res, req.query.fittings === '1');
});

// Only a fit page of this site: never an address from elsewhere (open redirect).
const fitPath = (v: unknown) => (typeof v === 'string' && /^\/fits\/\d{1,9}$/.test(v) ? v : null);

// GET /auth/grant-fittings?returnTo=/fits/<id>: ask EVE for permission to save
// fittings. Runs as an add-character sign-in on the signed-in account, so the
// character that comes back (normally the active one) has its token replaced
// and the active character stays; then back to the fit page.
authRouter.get('/grant-fittings', async (req, res) => {
  const ctx = await signedIn(req);
  if (!ctx || !config.saveFittings) { res.redirect(`${config.frontendUrl}/`); return; }
  req.session.addToAccount = ctx.accountId;
  const back = fitPath(req.query.returnTo);
  if (back) req.session.returnTo = back; else delete req.session.returnTo;
  toSso(req, res, true);
});

// GET /auth/callback: EVE SSO returns here.
authRouter.get('/callback', async (req: Request, res: Response) => {
  const { code, state, error } = req.query as Record<string, string | undefined>;
  const expected = req.session.oauthState;
  // EVE sent the pilot back without a code (they declined, or the EVE
  // application doesn't allow a scope asked for): back where they started,
  // with a reason, rather than a bare error. The state must still match.
  if (!code && error && state && expected && state === expected) {
    delete req.session.oauthState;
    const back = fitPath(req.session.returnTo);
    const adding = req.session.addToAccount !== undefined;
    delete req.session.addToAccount;
    delete req.session.returnTo;
    res.redirect(back ? `${config.frontendUrl}${back}?grant_error=1` : `${config.frontendUrl}/?${adding ? 'add_error' : 'error'}=sso_failed`);
    return;
  }
  if (!code || !state || !expected || state !== expected) {
    res.status(400).json({ error: 'Invalid OAuth state' });
    return;
  }
  delete req.session.oauthState;
  // Adding a character: only while still signed in to the account that asked.
  const addTo = req.session.addToAccount;
  delete req.session.addToAccount;
  const returnTo = fitPath(req.session.returnTo);
  delete req.session.returnTo;
  const adding = addTo !== undefined && (await signedIn(req))?.accountId === addTo ? addTo : null;
  const fail = (reason: string) => res.redirect(`${config.frontendUrl}/?${adding !== null ? 'add_error' : 'error'}=${reason}`);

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
    let claims: { sub: string; name: string; owner?: unknown };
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
    const owner = typeof claims.owner === 'string' && claims.owner ? claims.owner : null;
    const { rows: [existing] } = await db.query<{ account_id: number; blocked: boolean; owner_hash: string | null }>(
      `SELECT account_id, blocked, owner_hash FROM users WHERE character_id = $1`, [characterId]);
    if (adding !== null) {
      if (existing?.blocked && !isAdminChar) { fail('blocked'); return; }
      const { rows: [n] } = await db.query<{ n: number }>(
        `SELECT count(*)::int AS n FROM users WHERE account_id = $1 AND character_id <> $2`, [adding, characterId]);
      if (n.n >= MAX_CHARACTERS) { fail('too_many_characters'); return; }
    }
    const choice = chooseAccount(adding, existing, owner);
    // Changed hands since it last signed in: the old owner's rights go too.
    const transferred = !!existing?.owner_hash && !!owner && existing.owner_hash !== owner;
    const rows = await withTx(async (tx) => {
      const accountId = choice !== 'new' ? choice
        : (await tx.query<{ id: number }>(`INSERT INTO accounts DEFAULT VALUES RETURNING id`)).rows[0].id;
      const { rows } = await tx.query<{ id: number; blocked: boolean }>(
        `INSERT INTO users (character_id, character_name, corp_id, alliance_id, access_token, refresh_token,
                            token_expires_at, esi_scopes, site_admin, last_login_at, affiliation_checked_at, account_id, owner_hash)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, NOW(), NOW(), $10, $11)
         ON CONFLICT (character_id) DO UPDATE SET
           character_name   = EXCLUDED.character_name,
           corp_id          = EXCLUDED.corp_id,
           alliance_id      = EXCLUDED.alliance_id,
           access_token     = EXCLUDED.access_token,
           refresh_token    = EXCLUDED.refresh_token,
           token_expires_at = EXCLUDED.token_expires_at,
           token_revoked_at = NULL,
           esi_scopes       = COALESCE(EXCLUDED.esi_scopes, users.esi_scopes),
           site_admin       = CASE WHEN $12 THEN EXCLUDED.site_admin ELSE users.site_admin OR EXCLUDED.site_admin END,
           last_login_at    = NOW(),
           affiliation_checked_at = NOW(),
           account_id       = EXCLUDED.account_id,
           owner_hash       = COALESCE(EXCLUDED.owner_hash, users.owner_hash),
           updated_at       = NOW()
         RETURNING id, blocked`,
        [characterId, claims.name, pilot.corpId, pilot.allianceId,
         encryptToken(tokens.access_token), encryptToken(tokens.refresh_token),
         new Date(Date.now() + tokens.expires_in * 1000), scopesFromAccessToken(tokens.access_token), isAdminChar, accountId, owner, transferred],
      );
      if (transferred) await tx.query(`DELETE FROM org_managers WHERE character_id = $1`, [characterId]);
      if (existing && existing.account_id !== accountId) {
        // It moved account: sessions signed in as it belong to the old one.
        await endSessions(tx, rows[0].id);
        // ...and it may leave an empty account behind.
        await tx.query(`DELETE FROM accounts a WHERE a.id = $1 AND NOT EXISTS (SELECT 1 FROM users u WHERE u.account_id = a.id)`,
          [existing.account_id]);
      }
      return rows;
    });
    if (transferred) log.info(`character ${characterId} changed owner: new account, manager and admin rights removed`);
    // ADMIN_CHAR_ID can't be locked out, so the install always has an admin.
    if (rows[0].blocked && !isAdminChar) {
      fail('blocked');
      return;
    }

    if (adding !== null) {
      // Added: the signed-in character stays active. Fresh session id all the same.
      const keep = req.session.userId!;
      await signIn(req, keep);
      res.redirect(returnTo ? `${config.frontendUrl}${returnTo}?granted=1` : `${config.frontendUrl}/?added=1`);
      return;
    }
    await signIn(req, rows[0].id);
    res.redirect(`${config.frontendUrl}/`);
  } catch (err) {
    log.error('callback error:', err);
    fail(err instanceof EsiBackoffError ? 'esi_unavailable' : 'sso_failed');
  }
});

/** A fresh session id (session fixation), signed in as this users row. */
async function signIn(req: Request, userId: number): Promise<void> {
  const { rows: [u] } = await db.query<{ character_id: string; character_name: string; corp_id: string | null; alliance_id: string | null; account_id: number }>(
    `SELECT character_id, character_name, corp_id, alliance_id, account_id FROM users WHERE id = $1`, [userId]);
  await new Promise<void>((resolve, reject) => req.session.regenerate((err) => (err ? reject(err) : resolve())));
  req.session.userId        = userId;
  req.session.characterId   = Number(u.character_id);
  req.session.characterName = u.character_name;
  req.session.corpId        = u.corp_id === null ? null : Number(u.corp_id);
  req.session.allianceId    = u.alliance_id === null ? null : Number(u.alliance_id);
  req.session.accountId     = u.account_id;
  await saveSession(req);
}

const characterParam = (v: unknown) => (typeof v === 'number' && Number.isInteger(v) && v > 0 ? v : null);

// POST /auth/switch-character { characterId }: make another character on this
// account the active one (whose skills the detail pages show).
authRouter.post('/switch-character', async (req, res) => {
  const ctx = await signedIn(req);
  if (!ctx) { res.status(401).json({ error: 'Not authenticated' }); return; }
  const target = ctx.characters.find((c) => c.characterId === characterParam(req.body?.characterId));
  if (!target) { res.status(404).json({ error: 'not_found' }); return; }
  // Its EVE token was revoked: it must sign in again (add it) first.
  if (!target.linked) { res.status(409).json({ error: 'relogin_needed' }); return; }
  await signIn(req, target.userId);
  res.json({ ok: true });
});

// POST /auth/remove-character { characterId }: take a character off this
// account (it becomes an account of its own). Not the active one.
authRouter.post('/remove-character', async (req, res) => {
  const ctx = await signedIn(req);
  if (!ctx) { res.status(401).json({ error: 'Not authenticated' }); return; }
  const id = characterParam(req.body?.characterId);
  if (id === ctx.active.characterId) { res.status(400).json({ error: 'active_character' }); return; }
  // Any character on the account, usable or not (a blocked alt can be removed too).
  const { rows: [u] } = await db.query<{ id: number }>(
    `SELECT id FROM users WHERE character_id = $1 AND account_id = $2`, [id, ctx.accountId]);
  if (!u) { res.status(404).json({ error: 'not_found' }); return; }
  await withTx(async (tx) => {
    const { rows: [a] } = await tx.query<{ id: number }>(`INSERT INTO accounts DEFAULT VALUES RETURNING id`);
    await tx.query(`UPDATE users SET account_id = $2 WHERE id = $1`, [u.id, a.id]);
    // Sessions signed in as it (on another device) were part of this account.
    await endSessions(tx, u.id);
  });
  res.json({ ok: true });
});

// POST /auth/logout
authRouter.post('/logout', (req, res) => {
  req.session.destroy(() => {
    res.clearCookie('connect.sid', { path: '/', httpOnly: true, sameSite: 'lax', secure: config.frontendIsHttps });
    res.json({ ok: true });
  });
});

// GET /auth/me: the signed-in pilot and the other characters on their
// account, or { user: null }. Read from the database each time, so a block,
// an admin change or a corp move shows up on the next page load.
authRouter.get('/me', async (req, res) => {
  if (!req.session.userId) { res.json({ user: null }); return; }
  const ctx = await signedIn(req);
  if (!ctx) {
    req.session.destroy(() => res.json({ user: null }));
    return;
  }
  const a = ctx.active;
  res.json({
    user: {
      id:            a.userId,
      characterId:   a.characterId,
      characterName: a.name,
      corpId:        a.corpId,
      allianceId:    a.allianceId,
      siteAdmin:     ctx.siteAdmin,
      managedOrgs:   ctx.managed.map((o) => ({ kind: o.kind, id: o.id })),
      scopes:        ctx.scopes,
      /** Whether this install can save fits to EVE (EVE_SAVE_FITTINGS). */
      canSaveFittings: config.saveFittings,
      characters:    ctx.characters.map((c) => ({ characterId: c.characterId, name: c.name, active: c === a, linked: c.linked })),
    },
  });
});
