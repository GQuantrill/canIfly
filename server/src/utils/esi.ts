import { config } from '../config.js';

// Every ESI call goes through here so they all carry the same User-Agent. CCP
// asks for one that names the app and a way to reach its operator; the contact
// comes from ESI_CONTACT and is left out when unset.
const VERSION = process.env.npm_package_version ?? '0';
const USER_AGENT = `canIfly/${VERSION}${config.esiContact ? ` (${config.esiContact})` : ''}`;

export const ESI_BASE = 'https://esi.evetech.net';

export function esiFetch(url: string, init: RequestInit = {}): Promise<Response> {
  return fetch(url, {
    ...init,
    signal: init.signal ?? AbortSignal.timeout(15_000),
    headers: { 'User-Agent': USER_AGENT, Accept: 'application/json', ...init.headers },
  });
}
