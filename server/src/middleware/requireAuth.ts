import type { Request, Response, NextFunction } from 'express';
import { db } from '../db.js';

export function requireAuth(req: Request, res: Response, next: NextFunction) {
  if (!req.session.userId) {
    res.status(401).json({ error: 'Not authenticated' });
    return;
  }
  next();
}

// Re-checks against the database on every call, so a site admin who is
// demoted or blocked loses access at once rather than when their session ends.
export async function requireSiteAdmin(req: Request, res: Response, next: NextFunction) {
  if (!req.session.userId) {
    res.status(401).json({ error: 'Not authenticated' });
    return;
  }
  const { rows } = await db.query<{ site_admin: boolean; blocked: boolean }>(
    `SELECT site_admin, blocked FROM users WHERE id = $1`, [req.session.userId]);
  const u = rows[0];
  if (!u || u.blocked) {
    res.status(401).json({ error: 'Not authenticated' });
    return;
  }
  if (!u.site_admin) {
    res.status(403).json({ error: 'Admin access required' });
    return;
  }
  next();
}
