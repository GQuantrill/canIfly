import { esiFetch, ESI_BASE } from '../utils/esi.js';
import { createLogger } from '../utils/logger.js';

const log = createLogger('names');

// Corporation and alliance names from ESI's public /universe/names/, cached in
// memory for a day. A failed lookup just leaves names out (the UI shows the
// id), so it never fails the request that wanted them.
const TTL_MS = 24 * 60 * 60 * 1000;
const MAX_CACHE = 20_000;
const cache = new Map<number, { name: string; at: number }>();

// After a failed lookup, pages skip it for a minute rather than each wait on ESI.
const RETRY_AFTER_FAILURE_MS = 60_000;
let failedAt = 0;

export function clearOrgNameCache(): void { cache.clear(); failedAt = 0; }

export async function orgNames(ids: number[]): Promise<Map<number, string>> {
  const out = new Map<number, string>();
  const now = Date.now();
  const missing: number[] = [];
  for (const id of new Set(ids)) {
    const hit = cache.get(id);
    if (hit && now - hit.at < TTL_MS) out.set(id, hit.name);
    else missing.push(id);
  }
  if (missing.length === 0 || now - failedAt < RETRY_AFTER_FAILURE_MS) return out;
  try {
    const res = await esiFetch(`${ESI_BASE}/latest/universe/names/`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(missing.slice(0, 1000)),
      signal: AbortSignal.timeout(5_000),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const body = await res.json() as { id?: unknown; name?: unknown }[];
    for (const r of Array.isArray(body) ? body : []) {
      if (typeof r.id !== 'number' || typeof r.name !== 'string') continue;
      cache.set(r.id, { name: r.name.slice(0, 200), at: now });
      out.set(r.id, r.name.slice(0, 200));
    }
    while (cache.size > MAX_CACHE) cache.delete(cache.keys().next().value as number);
  } catch (err) {
    failedAt = now;
    log.warn('name lookup failed:', err);
  }
  return out;
}
