import { createHash } from 'node:crypto';

// Every environment variable the server reads is parsed and checked here, once,
// at startup. A bad value stops the server rather than running half-configured.
// New variables also go in docker-compose.yml (the server's environment list)
// and .env.example.

function parseIdList(raw: string | undefined): number[] {
  return (raw ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
    .map((s) => parseInt(s, 10))
    .filter((n) => Number.isInteger(n) && n > 0);
}

function intEnv(raw: string | undefined, def: number, min = 0): number {
  const n = parseInt(raw ?? '', 10);
  return Number.isFinite(n) && n >= min ? n : def;
}

const isProd = process.env.NODE_ENV === 'production';
const isDev  = process.env.NODE_ENV === 'development';

function fatal(msg: string): never {
  console.error(`FATAL: ${msg}`);
  process.exit(1);
}

// The guessable dev fallback is a session-forgery risk, so it applies only
// when NODE_ENV is explicitly "development".
if (!isDev && !process.env.SESSION_SECRET) fatal('SESSION_SECRET must be set (NODE_ENV is not "development")');

const FRONTEND_URL = process.env.FRONTEND_URL ?? 'http://localhost:5176';
if (!URL.canParse(FRONTEND_URL)) fatal('FRONTEND_URL is not a valid URL');

if (isProd && !process.env.EVE_CLIENT_ID)     fatal('EVE_CLIENT_ID must be set in production');
if (isProd && !process.env.EVE_CLIENT_SECRET) fatal('EVE_CLIENT_SECRET must be set in production');

// AES-256 key for the stored EVE tokens. 64 hex chars (openssl rand -hex 32)
// are used as-is; anything else is SHA-256'd into a key.
const TOKEN_ENC_RAW = process.env.TOKEN_ENCRYPTION_KEY;
if (!TOKEN_ENC_RAW) fatal('TOKEN_ENCRYPTION_KEY must be set (openssl rand -hex 32)');
const isHex64Key = /^[0-9a-fA-F]{64}$/.test(TOKEN_ENC_RAW);
if (!isHex64Key && TOKEN_ENC_RAW.length < 32) {
  console.warn('WARNING: TOKEN_ENCRYPTION_KEY is weak; use 64 hex chars (openssl rand -hex 32)');
}

// How many reverse proxies sit in front of the server, for Express's
// `trust proxy`. It decides which X-Forwarded-For entry is the client, which
// every IP-keyed rate limit buckets on. 1 = nginx only, 2 = Traefik + nginx.
const TRUST_PROXY = intEnv(process.env.TRUST_PROXY, 1, 0);

// Optional login allow-list. Both empty (the default) = any EVE character may
// log in, which is what a public doctrine site wants. A corp or alliance that
// self-hosts for itself sets one or both.
const ACCESS_CORP_IDS     = parseIdList(process.env.ACCESS_CORP_IDS);
const ACCESS_ALLIANCE_IDS = parseIdList(process.env.ACCESS_ALLIANCE_IDS);

// Daily check for a new CCP SDE build (re-imports only when it changed). On
// unless SDE_AUTO_UPDATE is 0/false/no/off. SDE_CHECK_UTC (HH:MM, default
// 11:30) is when: EVE downtime is 11:00 and CCP publishes the SDE soon after.
// "Save to EVE" (needs esi-fittings.write_fittings on the EVE application).
// On unless EVE_SAVE_FITTINGS is 0/false/no/off. Only a pilot pressing the
// button ever asks for the scope, so plain sign-in works on an application
// without it.
const SAVE_FITTINGS = !/^(0|false|no|off)$/i.test((process.env.EVE_SAVE_FITTINGS ?? '').trim());
const SDE_AUTO_UPDATE = !/^(0|false|no|off)$/i.test((process.env.SDE_AUTO_UPDATE ?? '').trim());
function parseHhmm(raw: string | undefined): { hour: number; minute: number } {
  const v = (raw ?? '').trim();
  if (!v) return { hour: 11, minute: 30 };
  const m = /^(\d{1,2}):(\d{2})$/.exec(v);
  const hour = m ? parseInt(m[1], 10) : NaN;
  const minute = m ? parseInt(m[2], 10) : NaN;
  if (!(hour >= 0 && hour <= 23 && minute >= 0 && minute <= 59)) fatal(`SDE_CHECK_UTC must be HH:MM (got "${v}")`);
  return { hour, minute };
}
const SDE_CHECK_UTC = parseHhmm(process.env.SDE_CHECK_UTC);

// The character that is always a site admin, so a fresh install can be run.
const ADMIN_CHAR_ID = process.env.ADMIN_CHAR_ID ? parseInt(process.env.ADMIN_CHAR_ID, 10) : null;

export const config = {
  isProd,
  isDev,
  frontendUrl:        FRONTEND_URL,
  frontendIsHttps:    FRONTEND_URL.startsWith('https://'),
  sessionSecret:      process.env.SESSION_SECRET ?? 'dev-only-session-secret-change-me',
  tokenEncryptionKey: isHex64Key ? TOKEN_ENC_RAW.toLowerCase() : createHash('sha256').update(TOKEN_ENC_RAW).digest('hex'),
  trustProxy:         TRUST_PROXY,
  eve: {
    clientId:     process.env.EVE_CLIENT_ID ?? '',
    clientSecret: process.env.EVE_CLIENT_SECRET ?? '',
    callbackUrl:  process.env.EVE_CALLBACK_URL ?? 'http://localhost:3002/auth/callback',
  },
  /** Contact for ESI's User-Agent, so CCP can reach the operator. Optional. */
  esiContact:        (process.env.ESI_CONTACT ?? '').trim(),
  adminCharId:       ADMIN_CHAR_ID,
  accessCorpIds:     ACCESS_CORP_IDS,
  accessAllianceIds: ACCESS_ALLIANCE_IDS,
  restricted:        ACCESS_CORP_IDS.length > 0 || ACCESS_ALLIANCE_IDS.length > 0,
  saveFittings:      SAVE_FITTINGS,
  sdeAutoUpdate:     SDE_AUTO_UPDATE,
  sdeCheckUtc:       SDE_CHECK_UTC,
};
