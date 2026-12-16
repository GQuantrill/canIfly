import 'dotenv/config';
// Forwards a rejected promise from an async route to the error handler instead
// of crashing the process. Must be imported before any routes are registered.
import 'express-async-errors';
import { config } from './config.js'; // validates env vars at startup
import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import session from 'express-session';
import connectPgSimple from 'connect-pg-simple';
import { db } from './db.js';
import { migrate } from './migrate.js';
import { authRouter } from './routes/auth.js';
import { adminRouter } from './routes/admin.js';
import { fitsRouter } from './routes/fits.js';
import { doctrinesRouter } from './routes/doctrines.js';
import { authLimiter, appLimiter, publicLimiter } from './middleware/rateLimits.js';
import { originGuard } from './middleware/originGuard.js';
import { slowRequests } from './middleware/slowRequests.js';
import { createLogger } from './utils/logger.js';
import { startSdeAutoUpdate } from './services/sde/update.js';

const log = createLogger('http');
const PgStore = connectPgSimple(session);
const PORT = process.env.PORT ?? 3002;

export function createApp(): express.Express {
  const app = express();
  app.set('trust proxy', config.trustProxy);
  app.disable('x-powered-by');
  app.use(slowRequests);

  // The server only ever returns JSON (nginx serves the SPA and owns its CSP),
  // so the API's own CSP is locked all the way down.
  app.use(helmet({
    contentSecurityPolicy: { useDefaults: false, directives: { defaultSrc: ["'none'"], frameAncestors: ["'none'"] } },
    crossOriginEmbedderPolicy: false,
  }));
  app.use(cors({ origin: config.frontendUrl, credentials: true }));
  // inflate: false refuses compressed bodies; nothing sends them.
  app.use(express.json({ limit: '1mb', inflate: false }));

  app.use(session({
    // No touch: with rolling off the expiry comes from the cookie, which
    // doesn't move, so a touch only rewrote the same value on every request.
    store: new PgStore({ pool: db, tableName: 'sessions', createTableIfMissing: true, disableTouch: true }),
    secret: config.sessionSecret,
    resave: false,
    saveUninitialized: false,
    cookie: { httpOnly: true, secure: config.frontendIsHttps, sameSite: 'lax', maxAge: 7 * 24 * 60 * 60 * 1000 },
  }));

  // CSRF defence in depth on state-changing requests (SameSite=lax is the first line).
  app.use(originGuard(config.frontendUrl));

  app.use(['/auth/login', '/auth/callback'], authLimiter);
  app.use('/auth', appLimiter, authRouter);
  app.use('/api/admin', appLimiter, adminRouter);
  app.use('/api/fits', appLimiter, fitsRouter);
  app.use('/api/doctrines', appLimiter, doctrinesRouter);

  app.get('/health', publicLimiter, (_req, res) => res.json({ ok: true }));

  // Logs the failure, answers a generic 500: stack traces stay in the logs.
  app.use((err: Error & { status?: number; type?: string }, req: express.Request, res: express.Response, _next: express.NextFunction) => {
    void _next;
    if (err.type === 'entity.parse.failed') { res.status(400).json({ error: 'Invalid JSON body' }); return; }
    if (err.type === 'encoding.unsupported') { res.status(415).json({ error: 'Compressed request bodies are not supported' }); return; }
    log.error(`${req.method} ${req.originalUrl.split('?')[0]} ->`, err);
    if (res.headersSent) return;
    res.status(err.status ?? 500).json({ error: 'internal' });
  });
  return app;
}

// Not started when imported by a test.
if (!process.env.VITEST) {
  migrate()
    .then(() => {
      createApp().listen(PORT, () => log.info(`canIfly server on http://localhost:${PORT}`));
      startSdeAutoUpdate();
    })
    .catch((err) => { console.error('Migration failed:', err); process.exit(1); });
}
