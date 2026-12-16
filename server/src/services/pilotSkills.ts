import { db } from '../db.js';
import { esiFetch, ESI_BASE } from '../utils/esi.js';
import { getValidToken } from '../utils/eveToken.js';
import { SCOPE } from '../utils/scopes.js';
import type { Attributes, PilotSkill, QueueEntry } from './skillCheck.js';

// A pilot's trained skills, attributes and (when granted) skill queue, from
// ESI. ESI caches these for 120s; we keep them for as long as ESI's Expires
// says (clamped to 30s..5min), so a page that loads several fits makes one
// set of ESI calls. Concurrent requests for the same character share one
// fetch, which also stops two token refreshes racing.

export interface PilotSkills {
  characterId: number;
  skills: Map<number, PilotSkill>;
  attributes: Attributes;
  queue: QueueEntry[];
  hasQueueScope: boolean;
  totalSp: number;
  fetchedAt: number;
  expiresAt: number;
}

export class EsiError extends Error {
  constructor(readonly status: number, what: string) {
    super(`ESI ${what}: HTTP ${status}`);
    this.name = 'EsiError';
  }
}

const MIN_TTL_MS = 30_000;
const MAX_TTL_MS = 5 * 60_000;
const MAX_CACHE = 5000; // characters; oldest dropped first

const cache = new Map<number, PilotSkills>();
const inflight = new Map<number, Promise<PilotSkills>>();

/** Test hook. */
export function clearPilotSkillsCache(): void { cache.clear(); inflight.clear(); failures.clear(); }

function ttlFrom(res: Response): number {
  const exp = Date.parse(res.headers.get('expires') ?? '');
  const ms = Number.isFinite(exp) ? exp - Date.now() : 120_000;
  return Math.min(MAX_TTL_MS, Math.max(MIN_TTL_MS, ms));
}

async function getJson(url: string, token: string, what: string): Promise<{ body: unknown; ttl: number }> {
  const res = await esiFetch(url, { headers: { Authorization: `Bearer ${token}` } });
  if (!res.ok) throw new EsiError(res.status, what);
  return { body: await res.json(), ttl: ttlFrom(res) };
}

const int = (v: unknown, lo: number, hi: number): number | null =>
  typeof v === 'number' && Number.isInteger(v) && v >= lo && v <= hi ? v : null;

export function parseSkills(body: unknown): { skills: Map<number, PilotSkill>; totalSp: number } {
  const o = (body ?? {}) as { skills?: unknown; total_sp?: unknown };
  const skills = new Map<number, PilotSkill>();
  if (Array.isArray(o.skills)) {
    for (const s of o.skills as Record<string, unknown>[]) {
      const id = int(s?.skill_id, 1, 2 ** 31 - 1);
      const trained = int(s?.trained_skill_level, 0, 5);
      const active = int(s?.active_skill_level, 0, 5);
      const sp = int(s?.skillpoints_in_skill, 0, 2 ** 31 - 1);
      if (id === null || trained === null || active === null || sp === null) continue;
      skills.set(id, { active, trained, sp });
    }
  }
  return { skills, totalSp: int(o.total_sp, 0, Number.MAX_SAFE_INTEGER) ?? 0 };
}

export function parseAttributes(body: unknown): Attributes {
  const o = (body ?? {}) as Record<string, unknown>;
  const a = (k: string) => int(o[k], 0, 100) ?? 17;
  return { charisma: a('charisma'), intelligence: a('intelligence'), memory: a('memory'), perception: a('perception'), willpower: a('willpower') };
}

export function parseQueue(body: unknown): QueueEntry[] {
  if (!Array.isArray(body)) return [];
  const out: (QueueEntry & { pos: number })[] = [];
  for (const e of body as Record<string, unknown>[]) {
    const skillId = int(e?.skill_id, 1, 2 ** 31 - 1);
    const level = int(e?.finished_level, 1, 5);
    const pos = int(e?.queue_position, 0, 1000) ?? 1000;
    if (skillId === null || level === null) continue;
    const finish = typeof e.finish_date === 'string' && Number.isFinite(Date.parse(e.finish_date)) ? e.finish_date : null;
    out.push({ skillId, level, finish, pos });
  }
  return out.sort((a, b) => a.pos - b.pos).map(({ skillId, level, finish }) => ({ skillId, level, finish }));
}

async function fetchPilotSkills(userId: number, characterId: number): Promise<PilotSkills> {
  const token = await getValidToken(userId, [SCOPE.skills]);
  const { rows } = await db.query<{ esi_scopes: string[] | null }>(`SELECT esi_scopes FROM users WHERE id = $1`, [userId]);
  const hasQueueScope = rows[0]?.esi_scopes?.includes(SCOPE.skillQueue) ?? false;

  const base = `${ESI_BASE}/latest/characters/${characterId}`;
  const [sk, at, qu] = await Promise.all([
    getJson(`${base}/skills/`, token, 'skills'),
    getJson(`${base}/attributes/`, token, 'attributes'),
    hasQueueScope ? getJson(`${base}/skillqueue/`, token, 'skillqueue') : Promise.resolve(null),
  ]);
  const { skills, totalSp } = parseSkills(sk.body);
  const now = Date.now();
  return {
    characterId,
    skills,
    totalSp,
    attributes: parseAttributes(at.body),
    queue: qu ? parseQueue(qu.body) : [],
    hasQueueScope,
    fetchedAt: now,
    expiresAt: now + Math.min(sk.ttl, at.ttl, qu?.ttl ?? Infinity),
  };
}

/**
 * The signed-in pilot's skills. `characterId` must be the user's own
 * character (the caller reads it from the users row, never from the request).
 * Throws ScopeMissingError, EsiError, EsiBackoffError, or a token error.
 */
export async function getPilotSkills(userId: number, characterId: number): Promise<PilotSkills> {
  const hit = cache.get(characterId);
  if (hit && hit.expiresAt > Date.now()) return hit;
  // ESI failed for this character a moment ago: answer the same, rather than
  // spend the server's shared error budget again on every page load.
  const failed = failures.get(characterId);
  if (failed && failed.until > Date.now()) throw failed.err;
  const pending = inflight.get(characterId);
  if (pending) return pending;
  const p = fetchPilotSkills(userId, characterId)
    .then((v) => {
      cache.delete(characterId);
      cache.set(characterId, v);
      if (cache.size > MAX_CACHE) cache.delete(cache.keys().next().value as number);
      return v;
    })
    .catch((err: unknown) => {
      // Token and scope errors cost no ESI call; ESI's own refusals and
      // outages are remembered for a minute.
      const name = err instanceof Error ? err.name : '';
      if (!['TokenInvalidError', 'ScopeMissingError', 'EsiBackoffError'].includes(name)) {
        failures.set(characterId, { err, until: Date.now() + FAILURE_TTL_MS });
      }
      throw err;
    })
    .finally(() => inflight.delete(characterId));
  inflight.set(characterId, p);
  return p;
}

const FAILURE_TTL_MS = 60_000;
const failures = new Map<number, { err: unknown; until: number }>();
