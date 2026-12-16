import { db } from '../db.js';
import { config } from '../config.js';
import type { Request } from 'express';
import { refreshStaleAffiliations } from './affiliation.js';
import { getValidToken, TokenInvalidError } from '../utils/eveToken.js';
import { createLogger } from '../utils/logger.js';

const log = createLogger('access');

export interface Pilot {
  characterId: number;
  corpId: number | null;
  allianceId: number | null;
}

export type OrgKind = 'corp' | 'alliance';
export interface Org { kind: OrgKind; id: number }

/** The login gate. Open to everyone unless ACCESS_CORP_IDS / ACCESS_ALLIANCE_IDS are set. */
export function isLoginPermitted(p: Pilot): boolean {
  if (!config.restricted) return true;
  if (p.characterId === config.adminCharId) return true;
  if (p.corpId != null && config.accessCorpIds.includes(p.corpId)) return true;
  if (p.allianceId != null && config.accessAllianceIds.includes(p.allianceId)) return true;
  return false;
}

/** The orgs whose doctrines this pilot may manage: org_managers rows matching their CURRENT corp/alliance. */
export async function managedOrgs(p: Pilot): Promise<Org[]> {
  const { rows } = await db.query<{ org_kind: OrgKind; org_id: string }>(
    `SELECT org_kind, org_id FROM org_managers
      WHERE character_id = $1
        AND ((org_kind = 'corp' AND org_id = $2) OR (org_kind = 'alliance' AND org_id = $3))`,
    [p.characterId, p.corpId, p.allianceId],
  );
  return rows.map((r) => ({ kind: r.org_kind, id: Number(r.org_id) }));
}

/**
 * The orgs whose doctrines this pilot may read: their own corp, and their
 * alliance when they have one. Visibility follows CURRENT membership, so it is
 * worked out from the corp/alliance refreshed at login.
 */
export function memberOrgs(p: Pilot): Org[] {
  const orgs: Org[] = [];
  if (p.corpId != null) orgs.push({ kind: 'corp', id: p.corpId });
  if (p.allianceId != null) orgs.push({ kind: 'alliance', id: p.allianceId });
  return orgs;
}

/**
 * Which account a character signing in belongs to. Adding: the account that
 * asked (the SSO login proves the player controls it now). Otherwise the
 * character keeps its account, unless EVE's owner hash shows it has changed
 * hands since: then it must not see, or switch to, the old owner's other
 * characters, and starts a new account. 'new' = create one.
 */
export function chooseAccount(adding: number | null, existing: { account_id: number; owner_hash: string | null } | undefined,
  owner: string | null): number | 'new' {
  if (adding !== null) return adding;
  if (!existing) return 'new';
  if (existing.owner_hash && owner && existing.owner_hash !== owner) return 'new';
  return existing.account_id;
}

/** Most characters one account can hold. */
export const MAX_CHARACTERS = 20;

export interface AccountCharacter extends Pilot {
  userId: number; name: string;
  /** Has a live EVE token. One without (revoked: sold, or the app was removed) grants no access and can't be switched to. */
  linked: boolean;
}

/** An org the account manages, and which of its characters is the manager there. */
export interface ManagedOrg extends Org { userId: number }

export interface AccountContext {
  accountId: number;
  /** The character the session is signed in as. */
  active: AccountCharacter;
  siteAdmin: boolean;
  scopes: string[] | null;
  /** Every usable character on the account, the active one first. */
  characters: AccountCharacter[];
  /** Orgs any of the characters is in now: what the account can read. */
  member: Org[];
  /** Orgs where one of the characters is a manager AND currently a member. */
  managed: ManagedOrg[];
}

type UserRow = {
  id: number; account_id: number; character_id: string; character_name: string;
  corp_id: string | null; alliance_id: string | null; blocked: boolean; site_admin: boolean;
  esi_scopes: string[] | null; affiliation_checked_at: Date | null; linked: boolean; revoked: boolean;
};

const USER_COLS = `id, account_id, character_id, character_name, corp_id, alliance_id, blocked, site_admin,
                   esi_scopes, affiliation_checked_at, refresh_token IS NOT NULL AS linked,
                   token_revoked_at IS NOT NULL AS revoked`;

const toCharacter = (u: UserRow): AccountCharacter => ({
  userId: u.id, name: u.character_name, characterId: Number(u.character_id),
  corpId: u.corp_id === null ? null : Number(u.corp_id),
  allianceId: u.alliance_id === null ? null : Number(u.alliance_id),
  linked: u.linked,
});

/**
 * Everything access depends on, read from the database for the signed-in
 * character (never from the session beyond its user id). Corp/alliance of
 * every character are refreshed when stale. Blocked characters, and on a
 * single-org install characters outside it, don't count. Null when the
 * signed-in character itself is gone or blocked; 'not_permitted' when it has
 * left a single-org install's allowed corp/alliance.
 */
export async function accountContext(userId: number): Promise<AccountContext | 'not_permitted' | null> {
  // The signed-in character always comes first: it is never cut by the limit.
  const read = async () => (await db.query<UserRow & { account_id: number }>(
    `SELECT ${USER_COLS} FROM users
      WHERE account_id = (SELECT account_id FROM users WHERE id = $1)
      ORDER BY (id = $1) DESC, id LIMIT ${MAX_CHARACTERS + 1}`, [userId])).rows;
  let rows = await read();
  if (rows.length === 0) return null;
  const asked = await refreshStaleAffiliations(
    rows.map((u) => ({ userId: u.id, characterId: Number(u.character_id), checkedAt: u.affiliation_checked_at })));
  if (asked) rows = await read();
  // Every 30 minutes, ask EVE whether it still vouches for each character: a
  // refresh refused as revoked (sold, app removed) clears the token, so the
  // character stops granting access even if no skill check ever runs. In the
  // background: an SSO outage must not hold up the page.
  for (const u of rows) if (u.linked) revalidate(u.id);
  const self = rows.find((u) => u.id === userId);
  if (!self) return null;
  const pinned = (u: UserRow) => config.adminCharId != null && Number(u.character_id) === config.adminCharId;
  if (self.blocked && !pinned(self)) return null;
  // EVE revoked this character's token: it signs in again before going on.
  if (self.revoked) return null;
  // A single-org install: the signed-in character has left the allowed corp/alliance.
  if (!isLoginPermitted(toCharacter(self))) return 'not_permitted';
  const usable = rows.filter((u) => (!u.blocked || pinned(u)) && isLoginPermitted(toCharacter(u)));
  const characters = [self, ...usable.filter((u) => u !== self)].map(toCharacter);

  // Access comes from the signed-in character and alts EVE still vouches
  // for. A sold alt's tokens are revoked, so its new corp's doctrines don't
  // leak to the seller between the sale and the buyer's first sign-in.
  const granting = characters.filter((c, i) => i === 0 || c.linked);
  const member: Org[] = [];
  for (const c of granting) {
    for (const o of memberOrgs(c)) if (!member.some((m) => m.kind === o.kind && m.id === o.id)) member.push(o);
  }
  // Manager rows for every granting character in one query; each counts only
  // for the character's CURRENT corp/alliance (as managedOrgs).
  const { rows: mgr } = await db.query<{ org_kind: OrgKind; org_id: string; character_id: string }>(
    `SELECT org_kind, org_id, character_id FROM org_managers WHERE character_id = ANY($1::bigint[])`,
    [granting.map((c) => c.characterId)]);
  const managed: ManagedOrg[] = [];
  for (const c of granting) {
    for (const r of mgr) {
      const id = Number(r.org_id);
      const current = r.org_kind === 'corp' ? c.corpId === id : c.allianceId === id;
      if (Number(r.character_id) === c.characterId && current && !managed.some((m) => m.kind === r.org_kind && m.id === id)) {
        managed.push({ kind: r.org_kind, id, userId: c.userId });
      }
    }
  }
  return {
    accountId: self.account_id, active: characters[0], siteAdmin: self.site_admin, scopes: self.esi_scopes,
    characters, member, managed,
  };
}

const TOKEN_CHECK_MS = 30 * 60 * 1000;
const tokenCheckedAt = new Map<number, number>();

/** Re-checks a character's EVE token in the background, at most every 30 minutes. */
function revalidate(userId: number): void {
  const last = tokenCheckedAt.get(userId);
  if (last !== undefined && Date.now() - last < TOKEN_CHECK_MS) return;
  tokenCheckedAt.set(userId, Date.now());
  getValidToken(userId)
    .catch((err) => { if (!(err instanceof TokenInvalidError)) log.warn(`token check failed for user ${userId}:`, err); });
}

/**
 * The account a request's session is signed in to, or null. The session is
 * bound to the account it signed in to: if its character has since moved
 * to another account (sold and signed in by the buyer, added elsewhere,
 * removed), the session no longer counts. A session from before accounts
 * existed takes the character's account on first use; characters that move
 * account also have their sessions deleted, so it can't be a stale one.
 */
export async function sessionAccount(req: Request): Promise<AccountContext | 'not_permitted' | null> {
  const userId = req.session?.userId;
  if (!userId) return null;
  const ctx = await accountContext(userId);
  if (!ctx || ctx === 'not_permitted') return ctx;
  if (req.session.accountId === undefined) req.session.accountId = ctx.accountId;
  else if (req.session.accountId !== ctx.accountId) return null;
  return ctx;
}

/** Ends every session signed in as this users row (it moved account or was blocked). */
export async function endSessions(q: Pick<typeof db, 'query'>, userId: number): Promise<void> {
  await q.query(`DELETE FROM sessions WHERE (sess->>'userId')::int = $1`, [userId]);
}

/** Test hook: forget when tokens were last checked. */
export function clearTokenChecks(): void { tokenCheckedAt.clear(); }
