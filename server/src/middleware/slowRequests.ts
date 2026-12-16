import type { NextFunction, Request, Response } from 'express';
import { createLogger } from '../utils/logger.js';

const log = createLogger('slow');

// Requests at or over this are logged. Normal API calls answer in tens of ms.
const SLOW_MS = 3_000;

/**
 * Logs requests that take SLOW_MS or longer, and ones abandoned before an
 * answer was sent. Path only: the query string can carry an SSO code or state.
 */
export function slowRequests(req: Request, res: Response, next: NextFunction): void {
  const start = performance.now();
  let done = false;
  const report = (finished: boolean) => {
    if (done) return;
    done = true;
    const ms = Math.round(performance.now() - start);
    if (ms < SLOW_MS) return;
    const path = req.originalUrl.split('?')[0];
    if (finished) log.warn(`slow request ${req.method} ${path} -> ${res.statusCode} in ${ms}ms`);
    else log.warn(`request abandoned ${req.method} ${path} after ${ms}ms, no response sent`);
  };
  res.on('finish', () => report(true));
  res.on('close', () => report(res.writableFinished));
  next();
}
