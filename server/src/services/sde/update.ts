import { rm } from 'node:fs/promises';
import { db } from '../../db.js';
import { config } from '../../config.js';
import { createLogger } from '../../utils/logger.js';
import { importSde, MIN_TYPES } from './importer.js';
import { downloadSde, fetchLatestBuild, openSdeZip } from './zip.js';
import { recomputeAllFits } from '../doctrines.js';

const log = createLogger('sde');

// Session-level advisory lock: one import at a time across the importer
// container, every server instance and a manual `yarn sde:import`.
const LOCK_KEY = 0x63_61_6e_53; // "canS"

export type SdeUpdateResult = 'updated' | 'unchanged' | 'unreachable' | 'locked';

export interface SdeUpdateOptions {
  /** Import even when the stored build matches CCP's latest. */
  force?: boolean;
  /** Import this zip instead of downloading (offline / pinned build). */
  zipPath?: string;
  /** Lower the sanity floor (tests only). */
  minTypes?: number;
}

export async function getInstalledSde(): Promise<{ version: string | null; updatedAt: Date | null }> {
  const { rows } = await db.query<{ value: string; updated_at: Date }>(
    `SELECT value, updated_at FROM sde_meta WHERE key = 'sde_version'`,
  );
  return { version: rows[0]?.value ?? null, updatedAt: rows[0]?.updated_at ?? null };
}

/**
 * Brings the SDE tables up to CCP's latest build. Cheap when nothing changed:
 * one HEAD request to CCP and an early return. Never wipes existing data when
 * CCP can't be reached.
 */
export async function runSdeUpdate(opts: SdeUpdateOptions = {}): Promise<SdeUpdateResult> {
  const client = await db.connect();
  let locked = false;
  try {
    const { rows } = await client.query<{ ok: boolean }>('SELECT pg_try_advisory_lock($1) AS ok', [LOCK_KEY]);
    locked = rows[0].ok;
    if (!locked) {
      log.info('another SDE import is running; skipping');
      return 'locked';
    }

    const { version: stored } = await getInstalledSde();
    let zipPath = opts.zipPath;
    let downloaded = false;

    if (!zipPath) {
      const latest = await fetchLatestBuild();
      if (!latest) {
        log.warn(`could not reach CCP for the latest SDE build; keeping ${stored ?? 'no data'}`);
        return 'unreachable';
      }
      if (!opts.force && stored === latest) {
        log.info(`SDE up to date (build ${stored})`);
        return 'unchanged';
      }
      log.info(`SDE build ${stored ?? 'none'} -> ${latest}; downloading`);
      zipPath = await downloadSde((m) => log.info(m));
      downloaded = true;
    }

    try {
      const source = await openSdeZip(zipPath);
      const r = await importSde(client, source, opts.minTypes ?? MIN_TYPES);
      log.info(
        `imported SDE build ${r.build}: ${r.types} types, ${r.groups} groups, ` +
        `${r.categories} categories, ${r.typeSkills} skill requirements, ${r.skills} skills` +
        (r.badLines ? `, ${r.badLines} unreadable lines skipped` : ''),
      );
      // CCP may have changed what items require; bring stored fits in line.
      const changed = await recomputeAllFits();
      if (changed) log.info(`re-computed skill levels for ${changed} fit(s)`);
    } finally {
      // The zip is only needed for the import; the next update downloads afresh.
      if (downloaded) await rm(zipPath, { force: true }).catch(() => {});
    }
    return 'updated';
  } finally {
    if (locked) await client.query('SELECT pg_advisory_unlock($1)', [LOCK_KEY]).catch(() => {});
    client.release();
  }
}

// ---- Daily check -----------------------------------------------------------

const DAY_MS = 24 * 60 * 60 * 1000;
// A catch-up check soon after boot, so a restart after the daily slot (or a
// fresh dev DB) doesn't wait up to a day.
const BOOT_CHECK_DELAY_MS = 60 * 1000;

let running = false;

async function scheduledCheck(): Promise<void> {
  if (running) return;
  running = true;
  try {
    await runSdeUpdate();
  } catch (err) {
    log.error('SDE update failed:', err);
  } finally {
    running = false;
  }
}

function msUntilNextUtc(hour: number, minute: number, now = new Date()): number {
  const next = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), hour, minute));
  if (next.getTime() <= now.getTime()) next.setUTCDate(next.getUTCDate() + 1);
  return next.getTime() - now.getTime();
}

/** Starts the boot catch-up and the daily check. Call once from the server. */
export function startSdeAutoUpdate(): void {
  if (!config.sdeAutoUpdate) {
    log.info('daily SDE check off (SDE_AUTO_UPDATE=0)');
    return;
  }
  const { hour, minute } = config.sdeCheckUtc;
  setTimeout(() => { void scheduledCheck(); }, BOOT_CHECK_DELAY_MS).unref();
  setTimeout(() => {
    void scheduledCheck();
    setInterval(() => { void scheduledCheck(); }, DAY_MS).unref();
  }, msUntilNextUtc(hour, minute)).unref();
  const hhmm = `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
  log.info(`daily SDE check at ${hhmm} UTC (first check in ${BOOT_CHECK_DELAY_MS / 1000}s)`);
}
