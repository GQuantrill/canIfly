import { db } from '../db.js';
import { esiFetch, ESI_BASE } from '../utils/esi.js';
import { createLogger } from '../utils/logger.js';

const log = createLogger('affiliation');

// A pilot's corp and alliance decide which doctrines they see and manage, and
// sessions last a week, so the values from login go stale when a pilot
// changes corp. Re-check with ESI's public affiliation endpoint (no token)
// once they're older than this. If ESI can't be reached the stored values
// stand until the next request tries again.
export const AFFILIATION_MAX_AGE_MS = 30 * 60 * 1000;

// After ESI fails, don't ask again for a while: every page load would
// otherwise wait on it and spend the server's shared ESI error budget.
const RETRY_AFTER_FAILURE_MS = 3 * 60 * 1000;
const failedAt = new Map<number, number>();
const inflight = new Map<number, Promise<void>>();

/** One ESI call for many characters (the endpoint takes a list). */
async function refreshMany(users: { userId: number; characterId: number }[]): Promise<void> {
  try {
    const res = await esiFetch(`${ESI_BASE}/latest/characters/affiliation/`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(users.map((u) => u.characterId)),
      signal: AbortSignal.timeout(5_000),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const body = await res.json() as { character_id?: unknown; corporation_id?: unknown; alliance_id?: unknown }[];
    for (const u of users) {
      const row = Array.isArray(body) ? body.find((r) => r?.character_id === u.characterId) : undefined;
      const corp = row?.corporation_id;
      const alliance = row?.alliance_id;
      if (typeof corp !== 'number' || !Number.isInteger(corp) || corp <= 0) {
        log.warn(`no affiliation for character ${u.characterId}`);
        failedAt.set(u.userId, Date.now());
        continue;
      }
      const allianceId = typeof alliance === 'number' && Number.isInteger(alliance) && alliance > 0 ? alliance : null;
      await db.query(
        `UPDATE users SET corp_id = $2, alliance_id = $3, affiliation_checked_at = NOW() WHERE id = $1`,
        [u.userId, corp, allianceId]);
      failedAt.delete(u.userId);
    }
  } catch (err) {
    log.warn(`could not refresh ${users.length} character(s):`, err);
    for (const u of users) failedAt.set(u.userId, Date.now());
  }
}

const isStale = (checkedAt: Date | null) => !checkedAt || Date.now() - checkedAt.getTime() >= AFFILIATION_MAX_AGE_MS;

/**
 * Re-checks corp/alliance with ESI for the characters whose stored values are
 * stale, in one call. A character whose refresh failed recently is skipped
 * (its stored values stand). Returns whether anything was asked for.
 */
export async function refreshStaleAffiliations(users: { userId: number; characterId: number; checkedAt: Date | null }[]): Promise<boolean> {
  const now = Date.now();
  const due = users.filter((u) => isStale(u.checkedAt) && now - (failedAt.get(u.userId) ?? 0) >= RETRY_AFTER_FAILURE_MS);
  const waits: Promise<void>[] = [];
  const fresh: { userId: number; characterId: number }[] = [];
  for (const u of due) {
    const p = inflight.get(u.userId);
    if (p) waits.push(p); else fresh.push(u);
  }
  if (fresh.length > 0) {
    const p = refreshMany(fresh).finally(() => { for (const u of fresh) inflight.delete(u.userId); });
    for (const u of fresh) inflight.set(u.userId, p);
    waits.push(p);
  }
  await Promise.all(waits);
  return due.length > 0;
}

/** Test hook: forget recent failures. */
export function clearAffiliationFailures(): void { failedAt.clear(); }
