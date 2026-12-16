import { Router } from 'express';
import { endSessions } from '../services/access.js';
import { db } from '../db.js';
import { config } from '../config.js';
import { requireSiteAdmin } from '../middleware/requireAuth.js';
import { getInstalledSde, getSdeCheckState, triggerSdeCheck } from '../services/sde/update.js';

// Site admin: users, and who manages each corp's or alliance's doctrines.
// Org managers manage their own org's doctrines from the doctrine routes
// (still to be built); this is the site-wide view.
export const adminRouter = Router();
adminRouter.use(requireSiteAdmin);

const isId = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v > 0;

// GET /api/admin/users
adminRouter.get('/users', async (_req, res) => {
  const { rows } = await db.query(
    `SELECT id, character_id::int AS "characterId", character_name AS "characterName",
            corp_id::int AS "corpId", alliance_id::int AS "allianceId",
            site_admin AS "siteAdmin", blocked, last_login_at AS "lastLoginAt"
       FROM users ORDER BY last_login_at DESC NULLS LAST LIMIT 500`);
  res.json({ users: rows });
});

// PATCH /api/admin/users/:id  { siteAdmin?, blocked? }
adminRouter.patch('/users/:id', async (req, res) => {
  const id = Number(req.params.id);
  const { siteAdmin, blocked } = req.body ?? {};
  if (!Number.isInteger(id) || id <= 0) { res.status(400).json({ error: 'bad id' }); return; }
  if (siteAdmin !== undefined && typeof siteAdmin !== 'boolean') { res.status(400).json({ error: 'bad siteAdmin' }); return; }
  if (blocked !== undefined && typeof blocked !== 'boolean') { res.status(400).json({ error: 'bad blocked' }); return; }

  const { rows } = await db.query<{ character_id: string }>(`SELECT character_id FROM users WHERE id = $1`, [id]);
  if (!rows[0]) { res.status(404).json({ error: 'not found' }); return; }
  // The bootstrap admin can't be demoted or blocked, and nobody can lock themselves out.
  const pinned = Number(rows[0].character_id) === config.adminCharId || id === req.session.userId;
  if (pinned && (siteAdmin === false || blocked === true)) {
    res.status(409).json({ error: 'cannot demote or block this user' });
    return;
  }
  await db.query(
    `UPDATE users SET site_admin = COALESCE($2, site_admin), blocked = COALESCE($3, blocked), updated_at = NOW()
      WHERE id = $1`, [id, siteAdmin ?? null, blocked ?? null]);
  if (blocked === true) {
    // End their sessions now, not when the cookie expires.
    await endSessions(db, id).catch(() => {});
  }
  res.json({ ok: true });
});

// GET /api/admin/org-managers
adminRouter.get('/org-managers', async (_req, res) => {
  const { rows } = await db.query(
    `SELECT m.org_kind AS "orgKind", m.org_id::bigint::text AS "orgId", m.character_id::bigint::text AS "characterId",
            u.character_name AS "characterName", m.created_at AS "createdAt"
       FROM org_managers m LEFT JOIN users u ON u.character_id = m.character_id
      ORDER BY m.org_kind, m.org_id, m.created_at`);
  res.json({ managers: rows });
});

// POST /api/admin/org-managers  { orgKind, orgId, characterId }
adminRouter.post('/org-managers', async (req, res) => {
  const { orgKind, orgId, characterId } = req.body ?? {};
  if ((orgKind !== 'corp' && orgKind !== 'alliance') || !isId(orgId) || !isId(characterId)) {
    res.status(400).json({ error: 'orgKind, orgId and characterId are required' });
    return;
  }
  await db.query(
    `INSERT INTO org_managers (org_kind, org_id, character_id, added_by) VALUES ($1, $2, $3, $4)
     ON CONFLICT DO NOTHING`, [orgKind, orgId, characterId, req.session.userId]);
  res.status(201).json({ ok: true });
});

// DELETE /api/admin/org-managers/:orgKind/:orgId/:characterId
adminRouter.delete('/org-managers/:orgKind/:orgId/:characterId', async (req, res) => {
  const { orgKind } = req.params;
  const orgId = Number(req.params.orgId), characterId = Number(req.params.characterId);
  if ((orgKind !== 'corp' && orgKind !== 'alliance') || !isId(orgId) || !isId(characterId)) {
    res.status(400).json({ error: 'bad manager' });
    return;
  }
  await db.query(`DELETE FROM org_managers WHERE org_kind = $1 AND org_id = $2 AND character_id = $3`,
    [orgKind, orgId, characterId]);
  res.json({ ok: true });
});

// GET /api/admin/sde -> installed build, this server's last check, schedule
adminRouter.get('/sde', async (_req, res) => {
  const installed = await getInstalledSde();
  const { lastCheck, running } = getSdeCheckState();
  const { hour, minute } = config.sdeCheckUtc;
  res.json({
    version: installed.version,
    importedAt: installed.updatedAt,
    lastCheck,
    running,
    autoUpdate: config.sdeAutoUpdate,
    checkUtc: `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`,
  });
});

// POST /api/admin/sde/check -> 202 (runs in the background; poll GET /sde)
adminRouter.post('/sde/check', (_req, res) => {
  if (!triggerSdeCheck()) { res.status(409).json({ error: 'already_running' }); return; }
  res.status(202).json({ ok: true });
});
