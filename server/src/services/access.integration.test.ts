import { describe, it, expect, beforeEach } from 'vitest';
import { ensureIntegrationDb, truncateAll } from '../test/integrationDb.js';
import { db } from '../db.js';
import { managedOrgs, memberOrgs } from './access.js';

const dbReady = await ensureIntegrationDb();

describe.skipIf(!dbReady)('managedOrgs (integration)', () => {
  beforeEach(truncateAll);

  it('only counts orgs the pilot is in now', async () => {
    await db.query(`INSERT INTO org_managers (org_kind, org_id, character_id) VALUES
      ('corp', 1, 50), ('alliance', 2, 50), ('corp', 3, 50)`);
    // Left corp 3; still in corp 1 and alliance 2.
    const orgs = await managedOrgs({ characterId: 50, corpId: 1, allianceId: 2 });
    expect(orgs).toEqual(expect.arrayContaining([{ kind: 'corp', id: 1 }, { kind: 'alliance', id: 2 }]));
    expect(orgs).toHaveLength(2);
  });

  it('gives nothing to a pilot with no rows', async () => {
    expect(await managedOrgs({ characterId: 51, corpId: 1, allianceId: null })).toEqual([]);
  });
});

describe('memberOrgs', () => {
  it('lists corp, and alliance when there is one', () => {
    expect(memberOrgs({ characterId: 1, corpId: 10, allianceId: null })).toEqual([{ kind: 'corp', id: 10 }]);
    expect(memberOrgs({ characterId: 1, corpId: 10, allianceId: 20 })).toHaveLength(2);
  });
});
