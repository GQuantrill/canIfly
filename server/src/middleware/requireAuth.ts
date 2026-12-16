import type { Request, Response, NextFunction } from 'express';
import { sessionAccount } from '../services/access.js';

export function requireAuth(req: Request, res: Response, next: NextFunction) {
  if (!req.session.userId) {
    res.status(401).json({ error: 'Not authenticated' });
    return;
  }
  next();
}

// Re-checks against the database on every call, so a site admin who is
// demoted or blocked loses access at once rather than when their session ends.
// Goes through the same account read as every other route: a session whose
// character moved account, or that left a single-org install, is out too.
export async function requireSiteAdmin(req: Request, res: Response, next: NextFunction) {
  const ctx = await sessionAccount(req);
  if (!ctx || ctx === 'not_permitted') {
    res.status(401).json({ error: 'Not authenticated' });
    return;
  }
  if (!ctx.siteAdmin) {
    res.status(403).json({ error: 'Admin access required' });
    return;
  }
  next();
}
