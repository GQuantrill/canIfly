import { Router, type Request, type Response, type NextFunction } from 'express';
import { db } from '../db.js';
import { sessionAccount, type AccountCharacter, type ManagedOrg, type Org, type OrgKind, type Pilot } from '../services/access.js';
import {
  getDoctrine, getFitDoctrine, getFitDetail, inOrgs, optionalItems, mergeSkillLevels, readLevels, writeLevels, withTx,
  recordHistory, levelChanges,
  MAX_DESCRIPTION, MAX_DOCTRINES_PER_ORG, MAX_FITS_PER_DOCTRINE, MAX_NAME, type DoctrineRow, type LevelRow,
} from '../services/doctrines.js';
import { getInstalledSde } from '../services/sde/update.js';
import { EftError, MAX_EFT_CHARS } from '../services/fits/eft.js';
import { FitError, resolveEft, resolveOptional, MAX_OPTIONAL_CHARS, type OptionalItems, type ResolvedFit } from '../services/fits/resolve.js';
import { getPilotSkills, EsiError, type PilotSkills } from '../services/pilotSkills.js';
import { checkFits, checkFitsFor, skillLabels, skillNames, skillPlanFor } from '../services/fitCheck.js';
import { allSkillsAtFive, fitContents, fitStats, missingByType, type ModuleState, type StatsOptions } from '../services/fits/stats.js';
import { orgNames } from '../services/orgNames.js';
import { esiLimiter } from '../middleware/rateLimits.js';
import { EsiBackoffError, ESI_BASE, esiFetch } from '../utils/esi.js';
import { config } from '../config.js';
import { SCOPE } from '../utils/scopes.js';
import { toEsiFitting, versionedName } from '../services/fits/eveFitting.js';
import { getValidToken, ScopeMissingError, TokenInvalidError } from '../utils/eveToken.js';
import { createLogger } from '../utils/logger.js';

const log = createLogger('doctrines');

// Doctrines and their fits. Every route checks org access:
//   read   = the doctrine's org is the pilot's CURRENT corp or alliance
//   write  = the pilot is also an org manager there (managedOrgs)
// A doctrine the pilot can't read answers 404, so ids don't leak existence.
export const doctrinesRouter = Router();

interface Ctx {
  /** The active character. */
  pilot: Pilot; userId: number;
  /** Every usable character on the account, the active one first. */
  characters: AccountCharacter[];
  member: Org[]; managed: ManagedOrg[];
}

// The account is re-read from the DB on every request: blocked pilots are cut
// off at once, and corp/alliance are refreshed when older than 30 minutes.
// A pilot reads the doctrines of every org any of their characters is in.
async function loadPilot(req: Request, res: Response, next: NextFunction) {
  const userId = req.session.userId;
  if (!userId) { res.status(401).json({ error: 'Not authenticated' }); return; }
  const a = await sessionAccount(req);
  if (a === 'not_permitted') { res.status(401).json({ error: 'not_permitted' }); return; }
  if (!a) { res.status(401).json({ error: 'Not authenticated' }); return; }
  const ctx: Ctx = { pilot: a.active, userId: a.active.userId, characters: a.characters, member: a.member, managed: a.managed };
  res.locals.ctx = ctx;
  next();
}
doctrinesRouter.use(loadPilot);

const ctxOf = (res: Response) => res.locals.ctx as Ctx;
const idParam = (v: string | undefined) => { const n = Number(v); return Number.isInteger(n) && n > 0 && n <= 2_147_483_647 ? n : null; };
const canRead = (c: Ctx, d: DoctrineRow) => inOrgs(c.member, d.orgKind, d.orgId);
const canWrite = (c: Ctx, d: DoctrineRow) => canRead(c, d) && inOrgs(c.managed, d.orgKind, d.orgId);
/** Which of the account's characters manages this org: history names them. */
const writer = (c: Ctx, kind: OrgKind, id: number) =>
  c.managed.find((m) => m.kind === kind && m.id === id)?.userId ?? c.userId;

function cleanName(v: unknown): string | null {
  if (typeof v !== 'string') return null;
  const s = v.trim();
  return s.length >= 1 && s.length <= MAX_NAME ? s : null;
}

function cleanDescription(v: unknown): string | null {
  if (v === undefined) return '';
  return typeof v === 'string' && v.length <= MAX_DESCRIPTION ? v.trim() : null;
}

const MAX_LABEL = 50;

/**
 * A fit role or doctrine group: undefined = not given, null = none (an
 * empty string clears it). A non-string or > 50 chars is answered with 400
 * here and gives false.
 */
function cleanLabel(res: Response, v: unknown): string | null | undefined | false {
  if (v === undefined) return undefined;
  if (v === null) return null;
  const s = typeof v === 'string' ? v.trim() : null;
  if (s === null || s.length > MAX_LABEL) { res.status(400).json({ error: 'bad_request' }); return false; }
  return s || null;
}

const isUniqueViolation = (err: unknown) => (err as { code?: string }).code === '23505';

// Resolve pasted EFT, answering the error itself. Unknown lines are refused
// unless the manager confirms (acceptUnknown), since an item we can't read
// is a requirement we can't count.
async function resolveForSave(res: Response, eft: unknown, acceptUnknown: unknown): Promise<ResolvedFit | null> {
  if (typeof eft !== 'string') { res.status(400).json({ error: 'empty' }); return null; }
  if (eft.length > MAX_EFT_CHARS) { res.status(413).json({ error: 'too_large' }); return null; }
  if (!(await getInstalledSde()).version) { res.status(503).json({ error: 'sde_missing' }); return null; }
  let r: ResolvedFit;
  try {
    r = await resolveEft(eft);
  } catch (err) {
    if (err instanceof EftError) { res.status(err.code === 'too_large' ? 413 : 400).json({ error: err.code }); return null; }
    if (err instanceof FitError) { res.status(422).json({ error: err.code, detail: err.detail }); return null; }
    throw err;
  }
  if (r.unknown.length > 0 && acceptUnknown !== true) {
    res.status(422).json({ error: 'unknown_lines', unknown: r.unknown });
    return null;
  }
  return r;
}

/**
 * The optional items text, answering the error itself: undefined = not given.
 * Unknown lines are refused unless the manager confirms, like the fit.
 */
async function optionalForSave(res: Response, shipName: string, v: unknown, acceptUnknown: unknown):
  Promise<{ text: string; resolved: OptionalItems } | null | undefined> {
  if (v === undefined) return undefined;
  if (typeof v !== 'string') { res.status(400).json({ error: 'bad_request' }); return null; }
  if (v.length > MAX_OPTIONAL_CHARS) { res.status(413).json({ error: 'too_large' }); return null; }
  let resolved: OptionalItems;
  try {
    resolved = await resolveOptional(shipName, v);
  } catch (err) {
    if (err instanceof EftError) { res.status(err.code === 'too_large' ? 413 : 400).json({ error: err.code }); return null; }
    throw err;
  }
  if (resolved.unknown.length > 0 && acceptUnknown !== true) {
    res.status(422).json({ error: 'unknown_lines', unknown: [], optionalUnknown: resolved.unknown });
    return null;
  }
  return { text: v.trim() ? v : '', resolved };
}

const computedLevels = (r: ResolvedFit) => new Map(r.skills.map((s) => [s.skillId, s.level]));

// ---- Doctrines --------------------------------------------------------------

// GET /api/doctrines -> { orgs: [{ kind, id, canManage }], doctrines: [...] }
doctrinesRouter.get('/', async (_req, res) => {
  const c = ctxOf(res);
  const names = await orgNames(c.member.map((o) => o.id));
  const orgs = c.member.map((o) => ({ ...o, name: names.get(o.id) ?? null, canManage: inOrgs(c.managed, o.kind, o.id) }));
  if (c.member.length === 0) { res.json({ orgs, doctrines: [] }); return; }
  const kinds = c.member.map((o) => o.kind);
  const ids = c.member.map((o) => o.id);
  const { rows } = await db.query(
    `SELECT d.id, d.org_kind AS "orgKind", d.org_id::float8 AS "orgId", d.name, d.description, d.category, d.updated_at AS "updatedAt",
            COALESCE(json_agg(json_build_object('id', f.id, 'name', f.name, 'role', f.role, 'shipTypeId', f.ship_type_id,
                     'shipName', COALESCE(t.name, '#' || f.ship_type_id), 'shipGroup', COALESCE(g.name, ''))
                     ORDER BY f.role NULLS LAST, f.name)
                     FILTER (WHERE f.id IS NOT NULL), '[]') AS fits
       FROM doctrines d
       JOIN unnest($1::text[], $2::bigint[]) AS o(kind, id) ON o.kind = d.org_kind AND o.id = d.org_id
       LEFT JOIN fits f ON f.doctrine_id = d.id
       LEFT JOIN sde_types t ON t.id = f.ship_type_id
       LEFT JOIN sde_groups g ON g.id = t.group_id
      GROUP BY d.id ORDER BY d.category NULLS LAST, d.name`,
    [kinds, ids],
  );
  res.json({ orgs, doctrines: rows });
});

// POST /api/doctrines { orgKind, orgId, name, description?, category? }
doctrinesRouter.post('/', async (req, res) => {
  const c = ctxOf(res);
  const { orgKind, orgId } = req.body ?? {};
  const name = cleanName(req.body?.name);
  const description = cleanDescription(req.body?.description);
  const category = cleanLabel(res, req.body?.category);
  if (category === false) return;
  if ((orgKind !== 'corp' && orgKind !== 'alliance') || typeof orgId !== 'number' || name === null || description === null) {
    res.status(400).json({ error: 'bad_request' });
    return;
  }
  if (!inOrgs(c.managed, orgKind, orgId)) { res.status(403).json({ error: 'not_manager' }); return; }
  const { rows: cnt } = await db.query<{ n: number }>(
    `SELECT count(*)::int AS n FROM doctrines WHERE org_kind = $1 AND org_id = $2`, [orgKind, orgId]);
  if (cnt[0].n >= MAX_DOCTRINES_PER_ORG) { res.status(409).json({ error: 'too_many_doctrines' }); return; }
  try {
    const { rows } = await db.query<{ id: number }>(
      `INSERT INTO doctrines (org_kind, org_id, name, description, category, created_by) VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
      [orgKind, orgId, name, description, category ?? null, writer(c, orgKind, orgId)]);
    await recordHistory(db, {
      orgKind, orgId, doctrineId: rows[0].id, userId: writer(c, orgKind, orgId), action: 'doctrine.create',
      detail: { name, ...(category ? { category } : {}) },
    });
    res.status(201).json({ id: rows[0].id });
  } catch (err) {
    if (isUniqueViolation(err)) { res.status(409).json({ error: 'name_taken' }); return; }
    throw err;
  }
});

/** Roles already used in an org's doctrines, to keep managers' names consistent. */
async function orgRoles(kind: string, id: number): Promise<string[]> {
  const { rows } = await db.query<{ role: string }>(
    `SELECT DISTINCT f.role FROM fits f JOIN doctrines d ON d.id = f.doctrine_id
      WHERE d.org_kind = $1 AND d.org_id = $2 AND f.role IS NOT NULL ORDER BY f.role LIMIT 200`, [kind, id]);
  return rows.map((r) => r.role);
}

/** Doctrine groups already used in an org. */
async function orgCategories(kind: string, id: number): Promise<string[]> {
  const { rows } = await db.query<{ category: string }>(
    `SELECT DISTINCT category FROM doctrines WHERE org_kind = $1 AND org_id = $2 AND category IS NOT NULL
      ORDER BY category LIMIT 200`, [kind, id]);
  return rows.map((r) => r.category);
}

// GET /api/doctrines/:id -> doctrine + fit summaries; managers also get
// roleSuggestions and categorySuggestions (what the org already uses)
doctrinesRouter.get('/:id(\\d+)', async (req, res) => {
  const c = ctxOf(res);
  const id = idParam(req.params.id);
  const d = id && await getDoctrine(id);
  if (!d || !canRead(c, d)) { res.status(404).json({ error: 'not_found' }); return; }
  // Summaries: the page lists fits; each fit's detail is its own request.
  const { rows: fits } = await db.query(
    `SELECT f.id, f.name, f.role, json_build_object('typeId', f.ship_type_id, 'name', COALESCE(t.name, '#' || f.ship_type_id)) AS ship,
            f.updated_at AS "updatedAt"
       FROM fits f LEFT JOIN sde_types t ON t.id = f.ship_type_id
      WHERE f.doctrine_id = $1 ORDER BY f.role NULLS LAST, f.name`, [d.id]);
  const orgName = (await orgNames([d.orgId])).get(d.orgId) ?? null;
  const canManage = canWrite(c, d);
  res.json({
    ...d, orgName, canManage, fits,
    roleSuggestions: canManage ? await orgRoles(d.orgKind, d.orgId) : [],
    categorySuggestions: canManage ? await orgCategories(d.orgKind, d.orgId) : [],
  });
});

// PATCH /api/doctrines/:id { name?, description?, category? }  (category null or '' clears it)
doctrinesRouter.patch('/:id(\\d+)', async (req, res) => {
  const c = ctxOf(res);
  const id = idParam(req.params.id);
  const d = id && await getDoctrine(id);
  if (!d || !canRead(c, d)) { res.status(404).json({ error: 'not_found' }); return; }
  if (!canWrite(c, d)) { res.status(403).json({ error: 'not_manager' }); return; }
  const name = req.body?.name === undefined ? d.name : cleanName(req.body.name);
  const description = req.body?.description === undefined ? d.description : cleanDescription(req.body.description);
  const given = cleanLabel(res, req.body?.category);
  if (given === false) return;
  const category = given === undefined ? d.category : given;
  if (name === null || description === null) { res.status(400).json({ error: 'bad_request' }); return; }
  try {
    await db.query(`UPDATE doctrines SET name = $2, description = $3, category = $4, updated_at = NOW() WHERE id = $1`,
      [d.id, name, description, category]);
    await recordHistory(db, {
      orgKind: d.orgKind, orgId: d.orgId, doctrineId: d.id, userId: writer(c, d.orgKind, d.orgId), action: 'doctrine.update',
      detail: {
        ...(name !== d.name ? { nameBefore: d.name, name } : {}),
        ...(category !== d.category ? { categoryBefore: d.category, category } : {}),
        descriptionChanged: description !== d.description,
      },
    });
  } catch (err) {
    if (isUniqueViolation(err)) { res.status(409).json({ error: 'name_taken' }); return; }
    throw err;
  }
  res.json({ ok: true });
});

// DELETE /api/doctrines/:id (its fits go with it)
doctrinesRouter.delete('/:id(\\d+)', async (req, res) => {
  const c = ctxOf(res);
  const id = idParam(req.params.id);
  const d = id && await getDoctrine(id);
  if (!d || !canRead(c, d)) { res.status(404).json({ error: 'not_found' }); return; }
  if (!canWrite(c, d)) { res.status(403).json({ error: 'not_manager' }); return; }
  await withTx(async (tx) => {
    await recordHistory(tx, { orgKind: d.orgKind, orgId: d.orgId, doctrineId: d.id, userId: writer(c, d.orgKind, d.orgId), action: 'doctrine.delete', detail: { name: d.name } });
    await tx.query(`DELETE FROM doctrines WHERE id = $1`, [d.id]);
  });
  res.json({ ok: true });
});

// GET /api/doctrines/:id/history -> { entries: [...], skillNames: { id: name } }
// Managers only: who changed what, newest first.
doctrinesRouter.get('/:id(\\d+)/history', async (req, res) => {
  const c = ctxOf(res);
  const id = idParam(req.params.id);
  const d = id && await getDoctrine(id);
  if (!d || !canRead(c, d)) { res.status(404).json({ error: 'not_found' }); return; }
  if (!canWrite(c, d)) { res.status(403).json({ error: 'not_manager' }); return; }
  const { rows } = await db.query<{ detail: { changes?: { skillId: number }[] } }>(
    `SELECT h.id::int, h.fit_id AS "fitId", h.action, h.detail, h.created_at AS "at",
            u.character_id::float8 AS "characterId", u.character_name AS "characterName"
       FROM doctrine_history h LEFT JOIN users u ON u.id = h.user_id
      WHERE h.doctrine_id = $1 ORDER BY h.created_at DESC, h.id DESC LIMIT 200`, [d.id]);
  const ids = rows.flatMap((r) => (r.detail.changes ?? []).map((x) => x.skillId));
  res.json({ entries: rows, skillNames: Object.fromEntries(await skillNames(ids)) });
});

// ---- Fits -------------------------------------------------------------------

// POST /api/doctrines/:id/fits { eft, optional?, name?, role?, acceptUnknown? }
doctrinesRouter.post('/:id(\\d+)/fits', async (req, res) => {
  const c = ctxOf(res);
  const id = idParam(req.params.id);
  const d = id && await getDoctrine(id);
  if (!d || !canRead(c, d)) { res.status(404).json({ error: 'not_found' }); return; }
  if (!canWrite(c, d)) { res.status(403).json({ error: 'not_manager' }); return; }
  const givenName = req.body?.name === undefined ? undefined : cleanName(req.body.name);
  const role = cleanLabel(res, req.body?.role);
  if (role === false) return;
  if (givenName === null) { res.status(400).json({ error: 'bad_request' }); return; }
  const r = await resolveForSave(res, req.body?.eft, req.body?.acceptUnknown);
  if (!r) return;
  const opt = await optionalForSave(res, r.ship.name, req.body?.optional, req.body?.acceptUnknown);
  if (opt === null) return;
  const optional = { text: opt?.text ?? '' };
  const name = givenName ?? (r.fitName.slice(0, MAX_NAME).trim() || r.ship.name);

  const fitId = await withTx(async (tx) => {
    // Lock the doctrine row so two concurrent adds can't both pass the cap.
    await tx.query(`SELECT 1 FROM doctrines WHERE id = $1 FOR UPDATE`, [d.id]);
    const { rows: cnt } = await tx.query<{ n: number }>(`SELECT count(*)::int AS n FROM fits WHERE doctrine_id = $1`, [d.id]);
    if (cnt[0].n >= MAX_FITS_PER_DOCTRINE) return null;
    const { rows } = await tx.query<{ id: number }>(
      `INSERT INTO fits (doctrine_id, name, ship_type_id, eft_text, items, role, created_by, optional_eft)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id`,
      [d.id, name, r.ship.typeId, req.body.eft, JSON.stringify(r.items), role ?? null, writer(c, d.orgKind, d.orgId), optional.text]);
    await writeLevels(tx, rows[0].id, mergeSkillLevels([], computedLevels(r)));
    await tx.query(`UPDATE doctrines SET updated_at = NOW() WHERE id = $1`, [d.id]);
    await recordHistory(tx, {
      orgKind: d.orgKind, orgId: d.orgId, doctrineId: d.id, fitId: rows[0].id, userId: writer(c, d.orgKind, d.orgId),
      action: 'fit.create', detail: { name, ship: r.ship.name, ...(role ? { role } : {}) },
    });
    return rows[0].id;
  });
  if (fitId === null) { res.status(409).json({ error: 'too_many_fits' }); return; }
  res.status(201).json(await getFitDetail(fitId));
});

async function fitForRead(req: Request, res: Response): Promise<{ fitId: number; d: DoctrineRow } | null> {
  const fitId = idParam(req.params.fitId);
  const d = fitId && await getFitDoctrine(fitId);
  if (!fitId || !d || !canRead(ctxOf(res), d)) { res.status(404).json({ error: 'not_found' }); return null; }
  return { fitId, d };
}

async function fitForWrite(req: Request, res: Response): Promise<{ fitId: number; d: DoctrineRow } | null> {
  const f = await fitForRead(req, res);
  if (f && !canWrite(ctxOf(res), f.d)) { res.status(403).json({ error: 'not_manager' }); return null; }
  return f;
}

// GET /api/doctrines/fits/:fitId
// -> the fit, and its doctrine's name, whether the pilot manages it, and (for
// managers) the org's role suggestions: all the fit page needs of the doctrine.
doctrinesRouter.get('/fits/:fitId(\\d+)', async (req, res) => {
  const f = await fitForRead(req, res);
  if (!f) return;
  const canManage = canWrite(ctxOf(res), f.d);
  res.json({
    ...await getFitDetail(f.fitId),
    doctrine: { name: f.d.name, canManage, roleSuggestions: canManage ? await orgRoles(f.d.orgKind, f.d.orgId) : [] },
  });
});

// PUT /api/doctrines/fits/:fitId { name?, role?, eft?, optional?, acceptUnknown? }  (role null or '' clears it)
// A new EFT re-computes the required levels and keeps manager-raised minimums
// and recommendations (mergeSkillLevels).
doctrinesRouter.put('/fits/:fitId(\\d+)', async (req, res) => {
  const f = await fitForWrite(req, res);
  if (!f) return;
  const name = req.body?.name === undefined ? undefined : cleanName(req.body.name);
  const role = cleanLabel(res, req.body?.role);
  if (role === false) return;
  if (name === null) { res.status(400).json({ error: 'bad_request' }); return; }
  let r: ResolvedFit | null = null;
  if (req.body?.eft !== undefined) {
    r = await resolveForSave(res, req.body.eft, req.body.acceptUnknown);
    if (!r) return;
  }
  // Optional items are read against the fit's ship (the new one when replacing).
  const { rows: [ship] } = await db.query<{ name: string | null }>(
    `SELECT t.name FROM fits f LEFT JOIN sde_types t ON t.id = f.ship_type_id WHERE f.id = $1`, [f.fitId]);
  const opt = await optionalForSave(res, r?.ship.name ?? ship?.name ?? '', req.body?.optional, req.body?.acceptUnknown);
  if (opt === null) return;
  await withTx(async (tx) => {
    const { rows: cur } = await tx.query<{ name: string; role: string | null; optional_eft: string }>(
      `SELECT name, role, optional_eft FROM fits WHERE id = $1 FOR UPDATE`, [f.fitId]);
    const detail: Record<string, unknown> = {};
    if (name !== undefined && name !== cur[0].name) {
      await tx.query(`UPDATE fits SET name = $2, updated_at = NOW() WHERE id = $1`, [f.fitId, name]);
      Object.assign(detail, { nameBefore: cur[0].name, name });
    }
    if (role !== undefined && role !== cur[0].role) {
      await tx.query(`UPDATE fits SET role = $2, updated_at = NOW() WHERE id = $1`, [f.fitId, role]);
      Object.assign(detail, { roleBefore: cur[0].role, role });
    }
    if (opt && opt.text !== cur[0].optional_eft) {
      await tx.query(`UPDATE fits SET optional_eft = $2, updated_at = NOW() WHERE id = $1`, [f.fitId, opt.text]);
      Object.assign(detail, { optionalChanged: true });
    }
    if (r) {
      await tx.query(
        `UPDATE fits SET ship_type_id = $2, eft_text = $3, items = $4, updated_at = NOW() WHERE id = $1`,
        [f.fitId, r.ship.typeId, req.body.eft, JSON.stringify(r.items)]);
      const before = await readLevels(tx, f.fitId);
      const after = mergeSkillLevels(before, computedLevels(r));
      await writeLevels(tx, f.fitId, after);
      Object.assign(detail, { eftReplaced: true, ship: r.ship.name, changes: levelChanges(before, after) });
    }
    if (Object.keys(detail).length > 0) {
      await tx.query(`UPDATE fits SET version = version + 1 WHERE id = $1`, [f.fitId]);
      await recordHistory(tx, {
        orgKind: f.d.orgKind, orgId: f.d.orgId, doctrineId: f.d.id, fitId: f.fitId,
        userId: writer(ctxOf(res), f.d.orgKind, f.d.orgId), action: 'fit.update', detail: { fit: name ?? cur[0].name, ...detail },
      });
    }
  });
  res.json(await getFitDetail(f.fitId));
});

// DELETE /api/doctrines/fits/:fitId
doctrinesRouter.delete('/fits/:fitId(\\d+)', async (req, res) => {
  const f = await fitForWrite(req, res);
  if (!f) return;
  await withTx(async (tx) => {
    const { rows } = await tx.query<{ name: string }>(`DELETE FROM fits WHERE id = $1 RETURNING name`, [f.fitId]);
    await recordHistory(tx, {
      orgKind: f.d.orgKind, orgId: f.d.orgId, doctrineId: f.d.id, fitId: f.fitId,
      userId: writer(ctxOf(res), f.d.orgKind, f.d.orgId), action: 'fit.delete', detail: { fit: rows[0]?.name },
    });
  });
  res.json({ ok: true });
});

// PUT /api/doctrines/fits/:fitId/skills { skills: [{ skillId, min, recommended }] }
// Sets levels for the skills listed; others are unchanged. min can't go below
// what the items require. A hand-added skill (not required) with min 0 and no
// recommendation is removed.
doctrinesRouter.put('/fits/:fitId(\\d+)/skills', async (req, res) => {
  const f = await fitForWrite(req, res);
  if (!f) return;
  const list: unknown = req.body?.skills;
  if (!Array.isArray(list) || list.length === 0 || list.length > 200) { res.status(400).json({ error: 'bad_request' }); return; }
  const lvl = (v: unknown, lo: number) => typeof v === 'number' && Number.isInteger(v) && v >= lo && v <= 5;
  const changes = new Map<number, { min: number; recommended: number | null }>();
  for (const s of list as { skillId?: unknown; min?: unknown; recommended?: unknown }[]) {
    if (!s || typeof s.skillId !== 'number' || !Number.isInteger(s.skillId) || s.skillId <= 0
      || !lvl(s.min, 0) || !(s.recommended === null || s.recommended === undefined || lvl(s.recommended, 1))) {
      res.status(400).json({ error: 'bad_request' });
      return;
    }
    // A recommended level no higher than the minimum adds nothing: stored as none
    // (lower is still refused below).
    const rec = (s.recommended as number | null | undefined) ?? null;
    changes.set(s.skillId, { min: s.min as number, recommended: rec !== null && rec === s.min ? null : rec });
  }
  // Only real skills can be added.
  const { rows: known } = await db.query<{ type_id: number }>(
    `SELECT type_id FROM sde_skills WHERE type_id = ANY($1::int[])`, [[...changes.keys()]]);
  if (known.length !== changes.size) { res.status(400).json({ error: 'unknown_skill' }); return; }

  const problem = await withTx(async (tx) => {
    await tx.query(`SELECT 1 FROM fits WHERE id = $1 FOR UPDATE`, [f.fitId]);
    const before = await readLevels(tx, f.fitId);
    const current = new Map(before.map((r) => [r.skillId, r]));
    for (const [skillId, ch] of changes) {
      const required = current.get(skillId)?.required ?? 0;
      if (ch.min < required) return { error: 'below_required', skillId, required };
      if (ch.recommended !== null && ch.recommended < ch.min) return { error: 'recommended_below_min', skillId };
      if (ch.min === 0 && ch.recommended === null) current.delete(skillId);
      else current.set(skillId, { skillId, required, min: ch.min, recommended: ch.recommended } satisfies LevelRow);
    }
    const after = [...current.values()];
    const diff = levelChanges(before, after);
    if (diff.length === 0) return null;
    await writeLevels(tx, f.fitId, after);
    const { rows: fr } = await tx.query<{ name: string }>(`UPDATE fits SET updated_at = NOW(), version = version + 1 WHERE id = $1 RETURNING name`, [f.fitId]);
    await recordHistory(tx, {
      orgKind: f.d.orgKind, orgId: f.d.orgId, doctrineId: f.d.id, fitId: f.fitId,
      userId: writer(ctxOf(res), f.d.orgKind, f.d.orgId), action: 'fit.levels', detail: { fit: fr[0].name, changes: diff },
    });
    return null;
  });
  if (problem) { res.status(400).json(problem); return; }
  res.json(await getFitDetail(f.fitId));
});

// ---- Pilot checks (ESI) -------------------------------------------------------

/** An ESI skills failure as the status and body the routes answer with. */
function skillsFailure(err: unknown): { status: number; body: Record<string, unknown>; retryAfter?: number } {
  if (err instanceof ScopeMissingError) return { status: 409, body: { error: 'scope_missing', missing: err.missing } };
  if (err instanceof TokenInvalidError) return { status: 409, body: { error: 'relogin_needed' } };
  if (err instanceof EsiBackoffError) return { status: 503, body: { error: 'esi_busy', retryAfter: err.retryAfterSec }, retryAfter: err.retryAfterSec };
  if (err instanceof EsiError && (err.status === 401 || err.status === 403)) return { status: 409, body: { error: 'relogin_needed' } };
  log.warn('skills fetch failed:', err);
  return { status: 502, body: { error: 'esi_unavailable' } };
}

type CharacterSkills = { ch: AccountCharacter; skills: PilotSkills | null; error: string | null };

// Skills of every character on the account (each its own token, never one
// taken from the request); a character whose skills can't be read carries
// its error code.
async function accountSkills(c: Ctx): Promise<(CharacterSkills & { failure?: ReturnType<typeof skillsFailure> })[]> {
  return mapLimit(c.characters, SKILLS_CONCURRENCY, async (ch): Promise<CharacterSkills & { failure?: ReturnType<typeof skillsFailure> }> => {
    try {
      return { ch, skills: await getPilotSkills(ch.userId, ch.characterId), error: null };
    } catch (err) {
      const failure = skillsFailure(err);
      return { ch, skills: null, error: String(failure.body.error), failure };
    }
  });
}

// Characters whose skills are fetched at once: a cold 20-character account
// shouldn't fire 60 ESI calls and 20 token refreshes in one burst.
const SKILLS_CONCURRENCY = 4;

async function mapLimit<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out = new Array<R>(items.length);
  let next = 0;
  const worker = async () => { while (next < items.length) { const i = next++; out[i] = await fn(items[i]); } };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return out;
}

// The active character's skills, answering the error itself.
async function activeSkillsOr(res: Response): Promise<PilotSkills | null> {
  const c = ctxOf(res);
  try {
    return await getPilotSkills(c.userId, c.pilot.characterId);
  } catch (err) {
    const failure = skillsFailure(err);
    if (failure.retryAfter !== undefined) res.set('Retry-After', String(failure.retryAfter));
    res.status(failure.status).json(failure.body);
    return null;
  }
}

const badgeOf = (ch: { status: string; minTrainSeconds: number; recommendedTrainSeconds: number; minNeedsOmega: boolean; clone: string }) => ({
  status: ch.status, minTrainSeconds: ch.minTrainSeconds, recommendedTrainSeconds: ch.recommendedTrainSeconds,
  minNeedsOmega: ch.minNeedsOmega, clone: ch.clone,
});

const STATE_CODES: Record<string, ModuleState> = { a: 'active', h: 'overheated', o: 'online', f: 'offline' };
const smallInt = (s: string) => (/^\d{1,9}$/.test(s) ? Number(s) : null);

/**
 * Optional stats query: states=12.0:h,13.1:f (module key: a/h/o/f),
 * boosts=42695,42696 (burst charges), booster=22468 (hull), mindlink=1.
 * Anything malformed is ignored rather than rejected; lists are capped.
 */
function statsOptions(q: Request['query']): StatsOptions {
  const str = (v: unknown) => (typeof v === 'string' && v.length <= 4000 ? v : '');
  const states = new Map<string, ModuleState>();
  for (const part of str(q.states).split(',').slice(0, 300)) {
    const [key, code] = part.split(':');
    const [line, copy] = (key ?? '').split('.');
    if (smallInt(line ?? '') !== null && smallInt(copy ?? '') !== null && code && STATE_CODES[code]) {
      states.set(`${Number(line)}.${Number(copy)}`, STATE_CODES[code]);
    }
  }
  const charges = [...new Set(str(q.boosts).split(',').slice(0, 20).flatMap((x) => { const n = smallInt(x); return n ? [n] : []; }))];
  const booster = smallInt(str(q.booster));
  return {
    states,
    boosts: charges.length ? { charges, boosterShip: booster || null, mindlink: q.mindlink === '1' } : undefined,
  };
}

// GET /api/doctrines/fits/:fitId/stats?skills=pilot|all5
// -> { skills, pilotAvailable, stats | null, missing: { [typeId]: [{ skillId, name, level, have }] } }
// Fitting-window numbers with the pilot's own skills (or every skill at V),
// and which fitted items the pilot can't use yet. Without the pilot's skills
// (ESI down, scope missing) it falls back to all-V and flags nothing.
// Not on esiLimiter: it's clicked often (module states), and its one ESI use
// is the cached, deduplicated skills fetch, which remembers failures.
doctrinesRouter.get('/fits/:fitId(\\d+)/stats', async (req, res) => {
  const f = await fitForRead(req, res);
  if (!f) return;
  const { rows: [fit] } = await db.query<{ ship_type_id: number; eft_text: string; optional_eft: string; ship_name: string | null }>(
    `SELECT f.ship_type_id, f.eft_text, f.optional_eft, t.name AS ship_name
       FROM fits f LEFT JOIN sde_types t ON t.id = f.ship_type_id WHERE f.id = $1`, [f.fitId]);
  if (!fit) { res.status(404).json({ error: 'not_found' }); return; }
  const c = ctxOf(res);
  let pilot: PilotSkills | null = null;
  try {
    pilot = await getPilotSkills(c.userId, c.pilot.characterId);
  } catch (err) {
    skillsFailure(err); // logs anything unexpected; the stats fall back to all V
  }
  const pilotLevels = pilot && new Map([...pilot.skills].map(([id, s]) => [id, s.active]));
  const mode = req.query.skills === 'all5' || !pilotLevels ? 'all5' : 'pilot';
  const levels = mode === 'pilot' && pilotLevels ? pilotLevels : await allSkillsAtFive();
  const stats = await fitStats(fit.ship_type_id, fit.eft_text, levels, statsOptions(req.query));
  const missing: Record<number, unknown> = {};
  if (pilotLevels) {
    const contents = await fitContents(fit.eft_text);
    const ids = contents ? [...contents.modules.map((m) => m.typeId), ...contents.drones.map((d) => d.typeId)] : [];
    // Optional items too, so the page can mark the ones this pilot can't use.
    ids.push(...(await optionalItems(fit.ship_name, fit.optional_eft)).map((i) => i.typeId));
    for (const [typeId, gaps] of await missingByType(ids, pilotLevels)) missing[typeId] = gaps;
  }
  res.json({ skills: mode, pilotAvailable: !!pilotLevels, stats, missing });
});

// GET /api/doctrines/check -> { fits: { [fitId]: badge }, fetchedAt, error,
//   characters: [{ characterId, name, active, error, fits: { [fitId]: badge } }] }
// Badges for every fit the account can see: `fits` for the active character,
// `characters` for each character on the account. A character whose skills
// can't be read (dead token, missing scope) carries an error code; when it's
// the active one, `error` says so and `fits` is empty, and the others'
// badges still come back. Only ESI backing off fails the whole request.

doctrinesRouter.get('/check', esiLimiter, async (req, res) => {
  const c = ctxOf(res);
  if (c.member.length === 0) { res.json({ fits: {}, fetchedAt: null, error: null, characters: [] }); return; }
  // ?doctrine=<id> or ?fit=<id> narrows the check to what a page shows.
  const doctrine = typeof req.query.doctrine === 'string' ? idParam(req.query.doctrine) : null;
  const fit = typeof req.query.fit === 'string' ? idParam(req.query.fit) : null;
  const { rows } = await db.query<{ id: number }>(
    `SELECT f.id FROM fits f JOIN doctrines d ON d.id = f.doctrine_id
       JOIN unnest($1::text[], $2::bigint[]) AS o(kind, id) ON o.kind = d.org_kind AND o.id = d.org_id
      WHERE ($3::int IS NULL OR d.id = $3) AND ($4::int IS NULL OR f.id = $4)`,
    [c.member.map((o) => o.kind), c.member.map((o) => o.id), doctrine, fit]);
  // Nothing to check: don't spend an ESI call (or the error budget) on it.
  if (rows.length === 0) { res.json({ fits: {}, fetchedAt: null, error: null, characters: [] }); return; }
  const all = await accountSkills(c);
  // ESI is backing off: every character would fail alike, so say it once.
  const busy = all.find((x) => x.failure?.status === 503);
  if (busy?.failure && all.every((x) => x.failure)) {
    res.set('Retry-After', String(busy.failure.retryAfter ?? 60)).status(503).json(busy.failure.body);
    return;
  }
  const readable = all.filter((x) => x.skills);
  const results = await checkFitsFor(rows.map((x) => x.id), readable.map((x) => x.skills!));
  const characters = all.map(({ ch, skills, error }) => {
    const fits: Record<number, unknown> = {};
    const r = skills ? results[readable.findIndex((x) => x.ch === ch)] : null;
    if (r) for (const [id, check] of r) fits[id] = badgeOf(check);
    return { characterId: ch.characterId, name: ch.name, active: ch === c.characters[0], error, fits };
  });
  const active = all[0];
  res.json({
    fits: characters[0].fits,
    fetchedAt: active.skills ? new Date(active.skills.fetchedAt).toISOString() : null,
    error: active.error,
    characters,
  });
});

// POST /api/doctrines/fits/:fitId/save-to-eve { optional?: boolean } -> the fit
// saved to the ACTIVE character's in-game fittings (EVE_SAVE_FITTINGS only).
// Needs the character to have granted esi-fittings.write_fittings: else 409
// scope_missing, and the page sends them to /auth/grant-fittings.
doctrinesRouter.post('/fits/:fitId(\\d+)/save-to-eve', esiLimiter, async (req, res) => {
  if (!config.saveFittings) { res.status(404).json({ error: 'not_found' }); return; }
  const f = await fitForRead(req, res);
  if (!f) return;
  const c = ctxOf(res);
  const detail = await getFitDetail(f.fitId);
  if (!detail) { res.status(404).json({ error: 'not_found' }); return; }
  const fitting = toEsiFitting({ name: versionedName(detail.name, detail.version), shipTypeId: detail.ship.typeId, layout: detail.layout, items: detail.items },
    f.d.name, req.body?.optional === true ? detail.optional.items : []);
  try {
    const token = await getValidToken(c.userId, [SCOPE.writeFittings]);
    const r = await esiFetch(`${ESI_BASE}/latest/characters/${c.pilot.characterId}/fittings/`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(fitting),
    });
    if (r.status === 401 || r.status === 403) { res.status(409).json({ error: 'relogin_needed' }); return; }
    if (!r.ok) {
      // ESI refuses a fitting it can't take (a full fittings list, items the ship
      // can't hold): say so rather than pretend it saved.
      log.warn(`save to EVE refused: HTTP ${r.status}`, (await r.text().catch(() => '')).slice(0, 300));
      res.status(502).json({ error: 'esi_rejected' });
      return;
    }
    res.json({ saved: true, name: fitting.name, characterName: c.characters[0].name });
  } catch (err) {
    const failure = skillsFailure(err);
    if (failure.retryAfter !== undefined) res.set('Retry-After', String(failure.retryAfter));
    res.status(failure.status).json(failure.body);
  }
});

// GET /api/doctrines/fits/:fitId/check -> full check with named gaps for the
// active character (every character's badge: GET /check?fit=<id>)
doctrinesRouter.get('/fits/:fitId(\\d+)/check', esiLimiter, async (req, res) => {
  const f = await fitForRead(req, res);
  if (!f) return;
  const pilot = await activeSkillsOr(res);
  if (!pilot) return;
  const ch = (await checkFits([f.fitId], pilot)).get(f.fitId)!;
  const [labels, planMin, planRecommended] = await Promise.all([
    skillLabels([...ch.missingMin, ...ch.missingRecommended].map((g) => g.skillId)),
    skillPlanFor(ch.missingMin, pilot),
    skillPlanFor(ch.missingRecommended, pilot),
  ]);
  const named = <T extends { skillId: number }>(gs: T[]) => gs.map((g) => ({
    ...g, name: labels.get(g.skillId)?.name ?? `#${g.skillId}`, group: labels.get(g.skillId)?.group ?? '' }));
  res.json({
    ...ch,
    missingMin: named(ch.missingMin),
    missingRecommended: named(ch.missingRecommended),
    // EVE's skill plan import: one "<Skill name> <level>" line per level.
    planMin,
    planRecommended,
    hasQueueScope: pilot.hasQueueScope,
    fetchedAt: new Date(pilot.fetchedAt).toISOString(),
  });
});
