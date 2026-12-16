import { describe, it, expect } from 'vitest';
import { ensureIntegrationDb } from './test/integrationDb.js';
import { db } from './db.js';
import { migrate, MIGRATIONS } from './migrate.js';

const dbReady = await ensureIntegrationDb();

describe.skipIf(!dbReady)('migrate (integration)', () => {
  it('records every migration once and is safe to run again', async () => {
    await migrate();
    const { rows } = await db.query<{ id: number }>('SELECT id FROM schema_migrations ORDER BY id');
    expect(rows.map((r) => r.id)).toEqual(MIGRATIONS.map((m) => m.id));
  });

  it('has unique, increasing ids', () => {
    const ids = MIGRATIONS.map((m) => m.id);
    expect(ids).toEqual([...ids].sort((a, b) => a - b));
    expect(new Set(ids).size).toBe(ids.length);
  });
});
