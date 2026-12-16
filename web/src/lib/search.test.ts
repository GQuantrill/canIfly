import { describe, it, expect } from 'vitest';
import type { DoctrineSummary } from '../api/types';
import { searchDoctrines, searchWords } from './search';

const fit = (id: number, name: string, shipName: string, shipGroup: string, role: string | null = null) =>
  ({ id, name, role, shipTypeId: id, shipName, shipGroup });
const docs: DoctrineSummary[] = [
  { id: 1, orgKind: 'corp', orgId: 1, name: 'Ferox Fleet', description: '', category: 'Shield',
    fits: [fit(1, 'Mainline', 'Ferox', 'Combat Battlecruiser', 'DPS'), fit(2, 'Logi', 'Scimitar', 'Logistics', 'Logi')] },
  { id: 2, orgKind: 'corp', orgId: 1, name: 'Nani', description: '', category: null,
    fits: [fit(3, 'Huggin', 'Huginn', 'Recon Ship', 'E-War'), fit(4, 'Naga', 'Naga Navy Issue', 'Combat Battlecruiser')] },
];
const ids = (q: string) => searchDoctrines(docs, searchWords(q)).map((r) => [r.doctrine.id, r.fits.map((f) => f.id)]);

describe('searchDoctrines', () => {
  it('shows everything for an empty search', () => {
    expect(ids('  ')).toEqual([[1, [1, 2]], [2, [3, 4]]]);
  });
  it('keeps every fit of a doctrine found by its name or group', () => {
    expect(ids('ferox')).toEqual([[1, [1, 2]]]);
    expect(ids('SHIELD')).toEqual([[1, [1, 2]]]);
  });
  it('finds fits by ship, ship class, role and name; other fits are hidden', () => {
    expect(ids('huginn')).toEqual([[2, [3]]]);
    expect(ids('battlecruiser')).toEqual([[1, [1]], [2, [4]]]);
    expect(ids('logi')).toEqual([[1, [2]]]);
    expect(ids('e-war')).toEqual([[2, [3]]]);
  });
  it('needs every word, across the doctrine and the fit', () => {
    expect(ids('nani battlecruiser')).toEqual([[2, [4]]]);
    expect(ids('shield recon')).toEqual([]);
  });
});
