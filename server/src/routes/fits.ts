import { Router } from 'express';
import { boostOptions } from '../services/fits/stats.js';
import { requireAuth } from '../middleware/requireAuth.js';
import { getInstalledSde } from '../services/sde/update.js';
import { EftError, MAX_EFT_CHARS } from '../services/fits/eft.js';
import { FitError, resolveEft } from '../services/fits/resolve.js';
import { db } from '../db.js';

// Fit tools for signed-in pilots. Nothing here reads or writes org data: it
// only resolves pasted text against the public SDE, so there is no org check.
export const fitsRouter = Router();
fitsRouter.use(requireAuth);

// POST /api/fits/parse  { eft }
// -> { ship, fitName, items, unknown, skills }   (skills = computed minimum)
fitsRouter.post('/parse', async (req, res) => {
  const eft = (req.body ?? {}).eft;
  if (typeof eft !== 'string') { res.status(400).json({ error: 'empty' }); return; }
  if (eft.length > MAX_EFT_CHARS) { res.status(413).json({ error: 'too_large' }); return; }
  if (!(await getInstalledSde()).version) { res.status(503).json({ error: 'sde_missing' }); return; }
  try {
    res.json(await resolveEft(eft));
  } catch (err) {
    if (err instanceof EftError) { res.status(err.code === 'too_large' ? 413 : 400).json({ error: err.code }); return; }
    if (err instanceof FitError) { res.status(422).json({ error: err.code, detail: err.detail }); return; }
    throw err;
  }
});

// GET /api/fits/boost-options -> { charges: [{ typeId, name, family }], ships: [{ typeId, name, group }] }
// Command burst charges and booster hulls for the fit page's fleet boosts.
fitsRouter.get('/boost-options', async (_req, res) => {
  res.set('Cache-Control', 'private, max-age=3600').json(await boostOptions());
});

// GET /api/fits/skills -> { skills: [{ id, name, group }] }  every published
// skill, for a manager adding a skill a fit doesn't require by itself.
fitsRouter.get('/skills', async (_req, res) => {
  const { rows } = await db.query<{ id: number; name: string; group: string }>(
    `SELECT t.id, t.name, COALESCE(g.name, '') AS "group"
       FROM sde_skills s JOIN sde_types t ON t.id = s.type_id
       LEFT JOIN sde_groups g ON g.id = t.group_id
      WHERE t.published ORDER BY t.name`);
  res.set('Cache-Control', 'private, max-age=3600').json({ skills: rows });
});
