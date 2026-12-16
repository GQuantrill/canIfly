// One-shot SDE import: applies migrations, then brings the SDE tables up to
// CCP's latest build (a no-op when already current). Exits non-zero on failure.
//
//   yarn sde:import                  download latest if newer, import
//   yarn sde:import path/to/sde.zip  import that zip (offline / pinned build)
//   FORCE_SDE_IMPORT=1 yarn sde:import   re-import even if current
//
// In Docker this is the `importer` service: node dist/scripts/sde-import.js
import 'dotenv/config';
import '../config.js'; // validates env
import { db } from '../db.js';
import { migrate } from '../migrate.js';
import { runSdeUpdate } from '../services/sde/update.js';

async function main(): Promise<number> {
  await migrate();
  const zipPath = process.argv[2];
  const force = process.env.FORCE_SDE_IMPORT === '1';
  const result = await runSdeUpdate({ force, zipPath });
  if (result === 'locked' || result === 'unreachable') {
    // Another import holds the lock, or CCP is down. Fine if data is already
    // there (compose must still start the server); fatal on an empty DB.
    const { rows } = await db.query<{ n: number }>('SELECT count(*)::int AS n FROM sde_types');
    if (rows[0].n === 0) {
      console.error(result === 'locked'
        ? 'Another SDE import is running and no SDE is imported yet.'
        : 'Could not reach CCP to download the SDE, and none is imported yet.');
      return 1;
    }
  }
  return 0;
}

main()
  .then(async (code) => { await db.end(); process.exit(code); })
  .catch(async (err) => {
    console.error('SDE import failed:', err instanceof Error ? err.message : err);
    await db.end().catch(() => {});
    process.exit(1);
  });
