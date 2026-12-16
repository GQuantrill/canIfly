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

const inflight = new Map<number, Promise<void>>();

async function refresh(userId: number, characterId: number): Promise<void> {
  try {
    const res = await esiFetch(`${ESI_BASE}/latest/characters/affiliation/`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify([characterId]),
      signal: AbortSignal.timeout(5_000),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const body = await res.json() as { character_id?: unknown; corporation_id?: unknown; alliance_id?: unknown }[];
    const row = Array.isArray(body) ? body.find((r) => r?.character_id === characterId) : undefined;
    const corp = row?.corporation_id;
    const alliance = row?.alliance_id;
    if (typeof corp !== 'number' || !Number.isInteger(corp) || corp <= 0) throw new Error('no affiliation in answer');
    const allianceId = typeof alliance === 'number' && Number.isInteger(alliance) && alliance > 0 ? alliance : null;
    await db.query(
      `UPDATE users SET corp_id = $2, alliance_id = $3, affiliation_checked_at = NOW() WHERE id = $1`,
      [userId, corp, allianceId]);
  } catch (err) {
    log.warn(`could not refresh character ${characterId}:`, err);
  }
}

/** Re-checks corp/alliance with ESI when the stored values are stale. */
export async function refreshAffiliationIfStale(userId: number, characterId: number, checkedAt: Date | null): Promise<void> {
  if (checkedAt && Date.now() - checkedAt.getTime() < AFFILIATION_MAX_AGE_MS) return;
  let p = inflight.get(userId);
  if (!p) {
    p = refresh(userId, characterId).finally(() => inflight.delete(userId));
    inflight.set(userId, p);
  }
  await p;
}
