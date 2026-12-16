import { config } from '../config.js';
import { createLogger } from './logger.js';

const log = createLogger('esi');

// Every ESI call goes through here so they all carry the same User-Agent. CCP
// asks for one that names the app and a way to reach its operator; the contact
// comes from ESI_CONTACT and is left out when unset.
const VERSION = process.env.npm_package_version ?? '0';
const USER_AGENT = `canIfly/${VERSION}${config.esiContact ? ` (${config.esiContact})` : ''}`;

export const ESI_BASE = 'https://esi.evetech.net';

// ESI allows ~100 errors per 60s window per IP, shared by everything on this
// server's IP; past it every request gets 420 until the window resets. Each
// response says how much budget is left, so stop sending when it runs low.
// Unlike nexum, a request arriving while blocked fails fast (EsiBackoffError)
// rather than sleeping up to a minute while holding an HTTP request open.
const SAFE_REMAIN = 10;
let blockedUntil = 0;

export class EsiBackoffError extends Error {
  constructor(readonly retryAfterSec: number) {
    super(`ESI error limit: backing off ${retryAfterSec}s`);
    this.name = 'EsiBackoffError';
  }
}

/** Test hook: forget any backoff. */
export function resetEsiBackoff(): void { blockedUntil = 0; }

export async function esiFetch(url: string, init: RequestInit = {}): Promise<Response> {
  const wait = blockedUntil - Date.now();
  if (wait > 0) throw new EsiBackoffError(Math.ceil(wait / 1000));

  const res = await fetch(url, {
    ...init,
    signal: init.signal ?? AbortSignal.timeout(15_000),
    headers: { 'User-Agent': USER_AGENT, Accept: 'application/json', ...init.headers },
  });

  const remainRaw = res.headers.get('x-esi-error-limit-remain');
  if (remainRaw != null || res.status === 420) {
    const remain = remainRaw != null ? parseInt(remainRaw, 10) : 0;
    const resetRaw = parseInt(res.headers.get('x-esi-error-limit-reset') ?? '60', 10);
    const resetSec = Number.isFinite(resetRaw) && resetRaw >= 0 && resetRaw <= 120 ? resetRaw : 60;
    if (res.status === 420 || remain <= 0) {
      blockedUntil = Date.now() + (resetSec + 1) * 1000;
      log.warn(`error limit hit (status ${res.status}); backing off ${resetSec + 1}s`);
    } else if (remain <= SAFE_REMAIN) {
      blockedUntil = Date.now() + 1000;
      log.warn(`error limit low (${remain} left); easing off`);
    }
  }
  return res;
}
