import { db } from '../db.js';
import { config } from '../config.js';

export interface Pilot {
  characterId: number;
  corpId: number | null;
  allianceId: number | null;
}

export type OrgKind = 'corp' | 'alliance';
export interface Org { kind: OrgKind; id: number }

/** The login gate. Open to everyone unless ACCESS_CORP_IDS / ACCESS_ALLIANCE_IDS are set. */
export function isLoginPermitted(p: Pilot): boolean {
  if (!config.restricted) return true;
  if (p.characterId === config.adminCharId) return true;
  if (p.corpId != null && config.accessCorpIds.includes(p.corpId)) return true;
  if (p.allianceId != null && config.accessAllianceIds.includes(p.allianceId)) return true;
  return false;
}

/** The orgs whose doctrines this pilot may manage: org_managers rows matching their CURRENT corp/alliance. */
export async function managedOrgs(p: Pilot): Promise<Org[]> {
  const { rows } = await db.query<{ org_kind: OrgKind; org_id: string }>(
    `SELECT org_kind, org_id FROM org_managers
      WHERE character_id = $1
        AND ((org_kind = 'corp' AND org_id = $2) OR (org_kind = 'alliance' AND org_id = $3))`,
    [p.characterId, p.corpId, p.allianceId],
  );
  return rows.map((r) => ({ kind: r.org_kind, id: Number(r.org_id) }));
}

/**
 * The orgs whose doctrines this pilot may read: their own corp, and their
 * alliance when they have one. Visibility follows CURRENT membership, so it is
 * worked out from the corp/alliance refreshed at login.
 */
export function memberOrgs(p: Pilot): Org[] {
  const orgs: Org[] = [];
  if (p.corpId != null) orgs.push({ kind: 'corp', id: p.corpId });
  if (p.allianceId != null) orgs.push({ kind: 'alliance', id: p.allianceId });
  return orgs;
}
