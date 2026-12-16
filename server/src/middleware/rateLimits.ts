import { rateLimit, ipKeyGenerator } from 'express-rate-limit';
import type { Request } from 'express';

// Signed-in traffic is limited per user, anonymous traffic per IP. Keying on
// the session keeps one busy user from rate-limiting everybody when the proxy
// hop count (TRUST_PROXY) is wrong and every request looks like one address.
// An account's characters share one allowance (switching character doesn't
// reset it); a session from before accounts is keyed on its character.
function userOrIpKey(req: Request): string {
  const accountId = req.session?.accountId;
  if (accountId != null) return `a:${accountId}`;
  const userId = req.session?.userId;
  return userId != null ? `u:${userId}` : ipKeyGenerator(req.ip ?? '');
}

const common = {
  windowMs: 60_000,
  standardHeaders: 'draft-7' as const,
  legacyHeaders: false,
  message: { error: 'Too many requests, please slow down.' },
};

// The SSO surface (login spam, state guessing). IP only: there's no session yet.
export const authLimiter = rateLimit({ ...common, limit: 20 });

// Signed-in app routes.
export const appLimiter = rateLimit({ ...common, keyGenerator: userOrIpKey, limit: 360 });

// Routes that call ESI for the user (skills). ESI errors count against a
// limit shared by the whole server's IP, so these are kept tighter.
export const esiLimiter = rateLimit({ ...common, keyGenerator: userOrIpKey, limit: 60 });

// Anonymous routes.
export const publicLimiter = rateLimit({ ...common, limit: 60 });
