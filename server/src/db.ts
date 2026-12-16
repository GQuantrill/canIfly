import pg from 'pg';

// Bounded pool with timeouts. The same pool backs the session store, so a slow
// or exhausted pool fails requests fast instead of hanging them.
export const db = new pg.Pool({
  host:     process.env.PG_HOST     ?? 'localhost',
  port:     parseInt(process.env.PG_PORT ?? '5432'),
  database: process.env.PG_DB       ?? 'canifly',
  user:     process.env.PG_USER,
  password: process.env.PG_PASSWORD,
  max:                     parseInt(process.env.PG_POOL_MAX ?? '20', 10),
  idleTimeoutMillis:       30_000,
  connectionTimeoutMillis: 5_000,
  statement_timeout:       15_000,
  // A transaction left open holds its row locks until it ends; Postgres ends it after this.
  idle_in_transaction_session_timeout: 60_000,
});
