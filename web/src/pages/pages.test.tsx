import { describe, it, expect, vi, beforeAll, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import i18n from '../i18n';
import { ApiError } from '../api/client';
import { StatusBadge } from '../components/StatusBadge';
import { History } from '../components/History';
import { EftForm } from '../components/EftForm';
import { Doctrines } from './Doctrines';

const rm = (typeId: number, name: string) => ({ typeId, name, key: `${typeId}.0`, canActivate: true, canOverheat: false, offline: false });


beforeAll(async () => { await i18n.changeLanguage('en'); });
// Folds are remembered in localStorage: every test starts from the defaults.
beforeEach(() => { localStorage.clear(); });

// Doctrine cards on the list start folded: open one by its name.
const openDoctrine = async (name: string) => fireEvent.click(await screen.findByRole('button', { name: `Show the fits of ${name}` }));

// Answers fetch() from a path -> body table, as the server would.
function mockApi(routes: Record<string, unknown>) {
  return vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
    const path = String(input);
    const key = Object.keys(routes).find((k) => path === k);
    if (!key) return new Response(JSON.stringify({ error: 'not_found' }), { status: 404 });
    return new Response(JSON.stringify(routes[key]), { status: 200, headers: { 'content-type': 'application/json' } });
  });
}

describe('StatusBadge', () => {
  it('shows the status and the training time left', () => {
    render(<StatusBadge badge={{ status: 'missing', minTrainSeconds: 2 * 86400 + 3600, recommendedTrainSeconds: 0, minNeedsOmega: false, clone: 'omega' }} />);
    expect(screen.getByText(/Can't fly yet/)).toBeTruthy();
    expect(screen.getByText(/2d 1h/)).toBeTruthy();
    expect(screen.queryByText('Needs Omega')).toBeNull();
  });

  it('tells an alpha when the fit needs Omega', () => {
    render(<StatusBadge badge={{ status: 'missing', minTrainSeconds: 60, recommendedTrainSeconds: 60, minNeedsOmega: true, clone: 'alpha' }} />);
    expect(screen.getByText('Needs Omega')).toBeTruthy();
  });

  it('says unknown with no data', () => {
    render(<StatusBadge badge={undefined} />);
    expect(screen.getByText('Unknown')).toBeTruthy();
  });
});

describe('EftForm', () => {
  it('lists unrecognised lines and can save anyway', async () => {
    const onSubmit = vi.fn()
      .mockRejectedValueOnce(new ApiError('/x', 422, { error: 'unknown_lines', unknown: [{ lineNo: 3, text: 'Mystery Module', reason: 'unknown_item' }] }))
      .mockResolvedValueOnce({});
    render(<EftForm submitLabel="Add fit" onSubmit={onSubmit} />);
    fireEvent.change(screen.getByLabelText('Fit (EFT)'), { target: { value: '[Rifter, x]\n\nMystery Module' } });
    fireEvent.click(screen.getByText('Add fit'));
    expect(await screen.findByText(/Mystery Module/)).toBeTruthy();
    expect(screen.getByText(/Line 3/)).toBeTruthy();
    fireEvent.click(screen.getByText('Save anyway'));
    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(2));
    expect(onSubmit.mock.calls[1][0]).toEqual({ eft: '[Rifter, x]\n\nMystery Module', optional: '', acceptUnknown: true });
    await waitFor(() => expect(screen.queryByText('Save anyway')).toBeNull());
  });

  it('shows a readable error for bad input', async () => {
    const onSubmit = vi.fn().mockRejectedValue(new ApiError('/x', 400, { error: 'no_header' }));
    render(<EftForm submitLabel="Add fit" onSubmit={onSubmit} />);
    fireEvent.change(screen.getByLabelText('Fit (EFT)'), { target: { value: 'nope' } });
    fireEvent.click(screen.getByText('Add fit'));
    expect(await screen.findByRole('alert')).toBeTruthy();
    expect(screen.getByRole('alert').textContent).toMatch(/\[Ship, Fit name\]/);
  });
});

describe('Doctrines page', () => {
  it('lists doctrines by org with a badge per fit, and a create form for managers', async () => {
    mockApi({
      '/api/doctrines': {
        orgs: [{ kind: 'corp', id: 98000001, name: 'Test Corp', canManage: true }, { kind: 'alliance', id: 99000001, name: null, canManage: false }],
        doctrines: [{ id: 1, orgKind: 'corp', orgId: 98000001, name: 'Rifters', description: '', fits: [{ id: 7, name: 'Fleet Rifter', shipTypeId: 587, shipName: 'Rifter' }] }],
      },
      '/api/doctrines/check': { fits: { 7: { status: 'can_fly', minTrainSeconds: 0, recommendedTrainSeconds: 0, minNeedsOmega: false, clone: 'omega' } }, fetchedAt: 'x', error: null, characters: [] },
    });
    render(<MemoryRouter><Routes><Route path="/" element={<Doctrines />} /></Routes></MemoryRouter>);
    expect(await screen.findByText('Test Corp')).toBeTruthy();
    expect(screen.getByText('Alliance 99000001')).toBeTruthy(); // no name from ESI
    expect(screen.queryByText('Fleet Rifter')).toBeNull(); // folded: name and counts only
    expect(await screen.findByText('Can fly 1 of 1')).toBeTruthy();
    await openDoctrine('Rifters');
    expect(screen.getByText('Fleet Rifter').getAttribute('href')).toBe('/fits/7');
    expect(await screen.findByText('Can fly')).toBeTruthy();
    expect(screen.getAllByPlaceholderText('New doctrine name')).toHaveLength(1); // only the managed org
  });

  it('shows the skills error once instead of badges', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => String(input) === '/api/doctrines'
      ? new Response(JSON.stringify({ orgs: [{ kind: 'corp', id: 1, name: 'C', canManage: false }],
          doctrines: [{ id: 1, orgKind: 'corp', orgId: 1, name: 'D', description: '', fits: [{ id: 2, name: 'F', shipTypeId: 587, shipName: 'Rifter' }] }] }), { status: 200 })
      : new Response(JSON.stringify({ error: 'scope_missing', missing: ['x'] }), { status: 409 }));
    render(<MemoryRouter><Doctrines /></MemoryRouter>);
    expect(await screen.findByText(/permission to read your skills/)).toBeTruthy();
    expect(screen.queryByText('Unknown')).toBeNull();
  });
});

describe('doctrine search', () => {
  it('finds fits by ship class across doctrines, opened, and says when nothing matches', async () => {
    const fit = (id: number, name: string, shipName: string, shipGroup: string) => ({ id, name, role: null, shipTypeId: 587, shipName, shipGroup });
    mockApi({
      '/api/doctrines': {
        orgs: [{ kind: 'corp', id: 1, name: 'C', canManage: false }],
        doctrines: [
          { id: 1, orgKind: 'corp', orgId: 1, name: 'Ferox Fleet', description: '', category: null,
            fits: [fit(1, 'Mainline', 'Ferox', 'Combat Battlecruiser'), fit(2, 'Scimi', 'Scimitar', 'Logistics')] },
          { id: 2, orgKind: 'corp', orgId: 1, name: 'Nani', description: '', category: null, fits: [fit(3, 'Huggin', 'Huginn', 'Recon Ship')] },
        ],
      },
      '/api/doctrines/check': { fits: {}, fetchedAt: 'x', error: null, characters: [] },
    });
    render(<MemoryRouter><Doctrines /></MemoryRouter>);
    const box = await screen.findByLabelText('Search doctrines, ships, classes, roles');
    fireEvent.change(box, { target: { value: 'logistics' } });
    expect(screen.getByText('Scimi')).toBeTruthy();
    expect(screen.queryByText('Mainline')).toBeNull();
    expect(screen.queryByText('Nani')).toBeNull();
    fireEvent.change(box, { target: { value: 'nothing like it' } });
    expect(screen.getByText('No doctrines match your search.')).toBeTruthy();
    fireEvent.change(box, { target: { value: '' } });
    expect(screen.getByText('Nani')).toBeTruthy();
    expect(screen.queryByText('Scimi')).toBeNull(); // folded again
  });
});

describe('History', () => {
  it('names who changed which levels', async () => {
    mockApi({
      '/api/doctrines/5/history': {
        entries: [
          { id: 2, fitId: 7, action: 'fit.levels', at: '2026-12-16T12:00:00Z', characterId: 1, characterName: 'Boss',
            detail: { fit: 'Fleet Rifter', changes: [{ skillId: 3301, before: { min: 2, recommended: null }, after: { min: 3, recommended: 4 } }] } },
          { id: 1, fitId: 7, action: 'fit.recompute', at: '2026-12-15T12:00:00Z', characterId: null, characterName: null,
            detail: { fit: 'Fleet Rifter', changes: [] } },
        ],
        skillNames: { 3301: 'Small Projectile Turret' },
      },
    });
    render(<History doctrineId={5} />);
    expect(await screen.findByText('Boss')).toBeTruthy();
    expect(screen.getByText(/changed skill levels in Fleet Rifter/)).toBeTruthy();
    expect(screen.getByText('Small Projectile Turret: II → III / IV')).toBeTruthy();
    expect(screen.getByText('canIfly')).toBeTruthy(); // system entry
  });
});

describe('grouped skills', () => {
  it('groups missing skills and folds a group away', async () => {
    const { MemoryRouter: R } = await import('react-router-dom');
    const gap = (skillId: number, name: string, group: string) =>
      ({ skillId, name, group, have: 0, need: 1, injected: true, trainSeconds: 60, queuedFinish: null, needsOmega: false });
    mockApi({
      '/api/doctrines/fits/7': { id: 7, doctrineId: 1, name: 'F', ship: rm(587, 'Rifter'), eft: '[Rifter, F]', items: [], skills: [], updatedAt: 'x', optional: { eft: '', items: [] } },
      '/api/doctrines/1': { id: 1, orgKind: 'corp', orgId: 1, orgName: 'C', name: 'D', description: '', canManage: false, fits: [] },
      '/api/doctrines/fits/7/check': { status: 'missing', minTrainSeconds: 120, recommendedTrainSeconds: 120, minNeedsOmega: false, clone: 'omega',
        missingMin: [gap(1, 'Light Drone Operation', 'Drones'), gap(2, 'Drones', 'Drones'), gap(3, 'Gunnery', 'Gunnery')],
        missingRecommended: [], hasQueueScope: true, fetchedAt: 'x', error: null, characters: [],
        planMin: [{ skillId: 2, level: 1, name: 'Drones' }, { skillId: 1, level: 1, name: 'Light Drone Operation' }, { skillId: 3, level: 1, name: 'Gunnery' }],
        planRecommended: [{ skillId: 2, level: 1, name: 'Drones' }, { skillId: 1, level: 1, name: 'Light Drone Operation' }, { skillId: 3, level: 1, name: 'Gunnery' }] },
    });
    const { FitPage } = await import('./FitPage');
    render(<R initialEntries={['/fits/7']}><Routes><Route path="/fits/:fitId" element={<FitPage />} /></Routes></R>);
    const drones = await screen.findByRole('button', { name: /Drones/ });
    // The skill plan, as EVE imports it; no second button when the recommended plan adds nothing.
    const write = vi.fn(() => Promise.resolve());
    Object.assign(navigator, { clipboard: { writeText: write } });
    fireEvent.click(screen.getByRole('button', { name: 'Copy skill plan (minimum)' }));
    expect(write).toHaveBeenCalledWith('Drones 1\nLight Drone Operation 1\nGunnery 1\n');
    expect(screen.queryByRole('button', { name: 'Copy skill plan (recommended)' })).toBeNull();
    expect(screen.getByText('Light Drone Operation')).toBeTruthy();
    fireEvent.click(drones);
    expect(drones.getAttribute('aria-expanded')).toBe('false');
    expect(screen.queryByText('Light Drone Operation')).toBeNull();
    expect(screen.getByText('Gunnery', { selector: 'td' })).toBeTruthy();
    expect(JSON.parse(localStorage.getItem('canifly.foldedSkillGroups')!)).toEqual({ gaps: ['Drones'] });
    // The section folds away, and stays folded in this browser.
    const head = screen.getByRole('button', { name: /Missing for the minimum/ });
    fireEvent.click(head);
    expect(head.getAttribute('aria-expanded')).toBe('false');
    expect(screen.queryByText('Gunnery', { selector: 'td' })).toBeNull();
    expect(JSON.parse(localStorage.getItem('canifly.panels')!)['gaps-min']).toBe(false);
  });
});

describe('folded groups', () => {
  it('are remembered per scope and survive bad stored data', async () => {
    const { renderHook, act } = await import('@testing-library/react');
    const { useCollapsed } = await import('../lib/skills');
    localStorage.setItem('canifly.foldedSkillGroups', 'not json');
    const a = renderHook(() => useCollapsed('skills'));
    expect(a.result.current.isOpen('Drones')).toBe(true);
    act(() => a.result.current.toggle('Drones'));
    expect(a.result.current.isOpen('Drones')).toBe(false);
    // A fresh mount (a reload) remembers it; the other scope does not.
    expect(renderHook(() => useCollapsed('skills')).result.current.isOpen('Drones')).toBe(false);
    expect(renderHook(() => useCollapsed('gaps')).result.current.isOpen('Drones')).toBe(true);
    localStorage.setItem('canifly.foldedSkillGroups', JSON.stringify({ skills: [1, 'Gunnery', null] }));
    const b = renderHook(() => useCollapsed('skills')).result.current;
    expect([b.isOpen('Gunnery'), b.isOpen('Drones')]).toEqual([false, true]);
  });
});

describe('doctrine roles', () => {
  it('lists fits under role headings, unassigned last', async () => {
    const fit = (id: number, name: string, role: string | null) => ({ id, name, role, shipTypeId: 587, shipName: 'Rifter' });
    mockApi({
      '/api/doctrines': {
        orgs: [{ kind: 'corp', id: 1, name: 'C', canManage: false }],
        doctrines: [{ id: 1, orgKind: 'corp', orgId: 1, name: 'NANI', description: '',
          fits: [fit(1, 'Naga', 'DPS'), fit(2, 'Basilisk', 'Logi'), fit(3, 'Spare', null)] }],
      },
      '/api/doctrines/check': { fits: {}, fetchedAt: 'x', error: null, characters: [] },
    });
    render(<MemoryRouter><Doctrines /></MemoryRouter>);
    await openDoctrine('NANI');
    await screen.findByText('Naga');
    expect(screen.getAllByRole('heading', { level: 4 }).map((h) => h.textContent)).toEqual(['\u25be DPS (1)', '\u25be Logi (1)', '\u25be No role (1)']);
  });

  it('has no role headings when no fit has a role', async () => {
    mockApi({
      '/api/doctrines': {
        orgs: [{ kind: 'corp', id: 1, name: 'C', canManage: false }],
        doctrines: [{ id: 1, orgKind: 'corp', orgId: 1, name: 'D', description: '',
          fits: [{ id: 1, name: 'F', role: null, shipTypeId: 587, shipName: 'Rifter' }] }],
      },
      '/api/doctrines/check': { fits: {}, fetchedAt: 'x', error: null, characters: [] },
    });
    render(<MemoryRouter><Doctrines /></MemoryRouter>);
    await openDoctrine('D');
    await screen.findByText('F');
    expect(screen.queryAllByRole('heading', { level: 4 })).toHaveLength(0);
  });

  it('sends the role typed when adding a fit', async () => {
    const onSubmit = vi.fn().mockResolvedValue({});
    render(<EftForm submitLabel="Add fit" withName roleSuggestions={['DPS', 'Logi']} onSubmit={onSubmit} />);
    fireEvent.change(screen.getByLabelText('Fit (EFT)'), { target: { value: '[Rifter, x]' } });
    fireEvent.change(screen.getByLabelText('Role'), { target: { value: ' Logi ' } });
    fireEvent.click(screen.getByText('Add fit'));
    await waitFor(() => expect(onSubmit).toHaveBeenCalledWith({ eft: '[Rifter, x]', optional: '', role: 'Logi' }));
  });
});

describe('doctrine groups', () => {
  const doc = (id: number, name: string, category: string | null) =>
    ({ id, orgKind: 'corp', orgId: 1, name, description: '', category, fits: [] });

  it('lists doctrines under group headings, ungrouped last, and offers the groups when creating', async () => {
    mockApi({
      '/api/doctrines': {
        orgs: [{ kind: 'corp', id: 1, name: 'C', canManage: true }],
        doctrines: [doc(1, 'Eagles', 'Armor'), doc(2, 'NANI', 'Shield'), doc(3, 'Ferox', 'Shield'), doc(4, 'Loose', null)],
      },
    });
    const { container } = render(<MemoryRouter><Doctrines /></MemoryRouter>);
    await screen.findByText('NANI');
    expect(screen.getAllByRole('heading', { level: 4 }).map((h) => h.textContent)).toEqual(['\u25be Armor (1)', '\u25be Shield (2)', '\u25be No group (1)']);
    const options = [...container.querySelectorAll('datalist option')].map((o) => o.getAttribute('value'));
    expect(options).toEqual(['Armor', 'Shield']);
  });

  it('has no group headings when no doctrine has a group', async () => {
    mockApi({
      '/api/doctrines': { orgs: [{ kind: 'corp', id: 1, name: 'C', canManage: false }], doctrines: [doc(1, 'A', null), doc(2, 'B', null)] },
    });
    render(<MemoryRouter><Doctrines /></MemoryRouter>);
    await screen.findByText('A');
    expect(screen.queryAllByRole('heading', { level: 4 })).toHaveLength(0);
  });
});

import { FittingRing } from '../components/FittingRing';
import { FitStats } from '../components/FitStats';
import { FitList } from '../components/FitList';
import type { FitStatsResponse } from '../api/types';

describe('FittingRing', () => {
  const layout = {
    slots: { high: 2, mid: 1, low: 0, rig: 0, subsystem: 0 },
    modules: { high: [rm(1, 'Gun'), rm(2, 'Smartbomb')], mid: [], low: [], rig: [], subsystem: [] },
  };
  it('marks what the pilot cannot use and explains it on hover', () => {
    render(<FittingRing shipTypeId={587} shipName="Rifter" layout={layout}
      missing={{ 2: [{ skillId: 9, name: 'Gunnery', level: 4, have: 2 }] }} />);
    const blocked = screen.getByLabelText("Smartbomb, Active (You can't use this yet)");
    expect(blocked.className).toContain('fitting-slot-blocked');
    expect(screen.getByLabelText('Gun, Active').className).not.toContain('fitting-slot-blocked');
    expect(screen.getByLabelText('Empty mid slot')).toBeTruthy();
    fireEvent.mouseEnter(blocked);
    const tip = screen.getByRole('tooltip');
    expect(tip.textContent).toContain('Smartbomb');
    expect(tip.textContent).toContain('High slot');
    expect(tip.textContent).toContain('Gunnery IV');
    expect(tip.textContent).toContain('you have II');
    fireEvent.mouseEnter(screen.getByLabelText('Gun, Active'));
    expect(screen.getByRole('tooltip').textContent).not.toContain('Gunnery');
  });
});

describe('FittingRing module states', () => {
  it('cycles a module on click and shows its state', () => {
    const onCycle = vi.fn();
    const hot = { ...rm(1, 'Gun'), canOverheat: true };
    render(<FittingRing shipTypeId={587} shipName="Rifter" onCycle={onCycle} states={{ '1.0': 'overheated' }}
      layout={{ slots: { high: 1, mid: 0, low: 0, rig: 0, subsystem: 0 }, modules: { high: [hot], mid: [], low: [], rig: [], subsystem: [] } }} />);
    const slot = screen.getByLabelText('Gun, Overheated');
    expect(slot.className).toContain('fitting-slot-overheated');
    fireEvent.click(slot);
    fireEvent.keyDown(slot, { key: 'Enter' });
    expect(onCycle).toHaveBeenCalledTimes(2);
    expect(onCycle).toHaveBeenCalledWith('1.0');
  });
});

describe('FitStats', () => {
  const bar = (used: number, total: number) => ({ used, total });
  const layer = { hp: 1000, resists: [0.5, 0.4, 0.3, 0.2] as [number, number, number, number] };
  const data: FitStatsResponse = {
    skills: 'pilot', pilotAvailable: true, missing: {},
    stats: {
      fitting: { cpu: bar(170, 162.5), power: bar(40, 51.25), calibration: bar(0, 400), turrets: bar(3, 3), launchers: bar(0, 2) },
      capacitor: { capacity: 312.5, rechargeSeconds: 93.75, usePerSecond: 10, stable: false, stablePercent: null, lastsSeconds: 95 },
      offense: { weaponDps: 100, weaponDpsSustained: 90, weaponVolley: 300, droneDps: 20, fighterDps: 0, fighterDpsSustained: 0, weaponDpsSpooled: 150, spoolSeconds: 12 },
      defense: { ehp: 5000, shield: layer, armor: layer, hull: layer, shieldRechargePerSecond: 15, repairPerSecond: { shield: 0, armor: 0, hull: 0 } },
      navigation: { maxVelocity: 456.25, alignSeconds: 3.2, warpSpeed: 5, signatureRadius: 35, mass: 1067000 },
      targeting: { maxRange: 28125, scanResolution: 825, maxTargets: 4, sensorStrength: 9.6 },
      drones: { bandwidth: bar(0, 0), bay: bar(0, 0), active: 0 },
      fighters: { tubes: bar(0, 0), squadrons: 0 },
      boosts: [],
      targets: [
        { typeId: 3, name: 'Mutadaptive Remote Armor Repairer', count: 1, kind: 'remoteArmor', value: 100, valueSpooled: 280, range: 5000, falloff: 0 },
        { typeId: 1, name: 'Stasis Webifier II', count: 2, kind: 'web', value: 60, valueSpooled: null, range: 10000, falloff: 0 },
        { typeId: 2, name: '200mm AutoCannon II', count: 3, kind: 'turret', value: null, valueSpooled: null, range: 1200, falloff: 5000 },
      ],
    },
  };
  it('shows the numbers, flags over-CPU and a capacitor that runs dry, and switches skills', () => {
    const onSkills = vi.fn();
    render(<FitStats data={data} skills="pilot" onSkills={onSkills} />);
    expect(screen.getByText('120.0')).toBeTruthy(); // total DPS
    expect(screen.getByText('Lasts 1m 35s')).toBeTruthy();
    expect(screen.getByLabelText('CPU').closest('.stat-meter')!.className).toContain('stat-bad');
    expect(screen.getByLabelText('Powergrid').closest('.stat-meter')!.className).not.toContain('stat-bad');
    expect(screen.getByText('456 m/s')).toBeTruthy();
    expect(screen.queryByText('Drones in space')).toBeNull(); // no drone bay
    expect(screen.getByText('90.0')).toBeTruthy(); // with reloads
    const web = screen.getByText(/Stasis Webifier II/).closest('tr')!;
    expect(web.textContent).toContain('2\u00d7');
    expect(web.textContent).toContain('60%');
    expect(web.textContent).toContain('10 km');
    expect(screen.getByText(/200mm AutoCannon II/).closest('tr')!.textContent).toContain('1.2 + 5.0 km');
    expect(screen.getByText(/Mutadaptive/).closest('tr')!.textContent).toContain('100.0–280.0 HP/s');
    fireEvent.click(screen.getByText('All skills V'));
    expect(onSkills).toHaveBeenCalledWith('all5');
  });
  it('says when the pilot skills are unavailable', () => {
    render(<FitStats data={{ ...data, skills: 'all5', pilotAvailable: false }} skills="all5" onSkills={() => {}} />);
    expect(screen.getByText(/couldn't be loaded/)).toBeTruthy();
    expect((screen.getByText('Your skills') as HTMLButtonElement).disabled).toBe(true);
  });
});

describe('foldable headings', () => {
  it('folds a role and remembers it', () => {
    localStorage.clear();
    const fits = [
      { id: 1, name: 'Naga', role: 'DPS', shipTypeId: 1, shipName: 'Naga' },
      { id: 2, name: 'Basi', role: 'Logi', shipTypeId: 2, shipName: 'Basilisk' },
    ];
    const view = () => render(<MemoryRouter><FitList foldKey="d1" fits={fits} badges={{}} checking={false} showBadges={false} /></MemoryRouter>);
    const { unmount } = view();
    fireEvent.click(screen.getByRole('button', { name: /DPS/ }));
    expect(screen.queryByText('Naga', { selector: 'a' })).toBeNull();
    expect(screen.getByText('Basi', { selector: 'a' })).toBeTruthy();
    unmount();
    view();
    expect(screen.getByRole('button', { name: /DPS/ }).getAttribute('aria-expanded')).toBe('false');
  });
});

import { SkillGroupHeader } from '../components/SkillGroup';

describe('skill group heading', () => {
  const head = (trained?: number) => render(<table><tbody>
    <SkillGroupHeader group="Armor" count={2} trained={trained} open columns={3} onToggle={() => {}} />
  </tbody></table>);
  it('shows trained of total when the pilot is known', () => {
    head(1);
    expect(screen.getByRole('button').textContent).toBe('▾ Armor (1 of 2)');
  });
  it('marks a fully trained group', () => {
    head(2);
    expect(screen.getByText('(2 of 2)').className).toContain('group-done');
  });
  it('falls back to the count without pilot skills', () => {
    head();
    expect(screen.getByRole('button').textContent).toBe('▾ Armor (2)');
  });
});

describe('Panel', () => {
  it('folds, keeps its summary visible and remembers the choice', async () => {
    const { Panel } = await import('../components/Panel');
    localStorage.removeItem('canifly.panels');
    const { unmount } = render(<Panel id="t1" title="Fitting" summary="157 DPS"><p>body</p></Panel>);
    expect(screen.getByText('body')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /Fitting/ }));
    expect(screen.queryByText('body')).toBeNull();
    expect(screen.getByText('157 DPS')).toBeTruthy();
    unmount();
    render(<Panel id="t1" title="Fitting"><p>body</p></Panel>);
    expect(screen.queryByText('body')).toBeNull();
    expect(screen.getByRole('button', { name: /Fitting/ }).getAttribute('aria-expanded')).toBe('false');
  });
});

describe('characters', () => {
  it('rings each character by status, and only the others can be picked', async () => {
    const { CharacterDots } = await import('../components/CharacterDots');
    const badge = (status: 'can_fly' | 'missing') => ({ status, minTrainSeconds: status === 'missing' ? 2 * 86400 + 3600 : 0, recommendedTrainSeconds: 0, minNeedsOmega: false, clone: 'omega' as const });
    const onPick = vi.fn();
    render(<CharacterDots onPick={onPick} characters={[
      { characterId: 1, name: 'Main', active: true, error: null, badge: badge('can_fly') },
      { characterId: 2, name: 'Alt', active: false, error: null, badge: badge('missing') },
      { characterId: 3, name: 'Old', active: false, error: 'relogin_needed', badge: null },
    ]} />);
    expect(screen.getByLabelText('Main (Active): Can fly').className).toContain('char-can_fly');
    expect(screen.queryByRole('button', { name: /Main/ })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: "Alt: Can't fly yet · 2d 1h" }));
    expect(onPick).toHaveBeenCalledWith(2);
    expect(screen.getByRole('button', { name: 'Old: skills not readable' }).className).toContain('char-unknown');
  });
});

describe('optional items', () => {
  it('lists them apart, marks what the pilot cannot use, and copies with or without them', async () => {
    const { MemoryRouter: R } = await import('react-router-dom');
    localStorage.setItem('canifly.panels', JSON.stringify({ items: true, eft: true }));
    const item = (typeId: number, name: string, qty = 1) => ({ typeId, name, categoryId: 7, qty, countsForSkills: false });
    mockApi({
      '/api/doctrines/fits/7': { id: 7, doctrineId: 1, name: 'F', ship: rm(587, 'Rifter'), eft: '[Rifter, F]\nDamage Control II', items: [item(2046, 'Damage Control II')],
        skills: [], updatedAt: 'x', version: 2, optional: { eft: 'Warrior II x2\nNanofiber', items: [item(2488, 'Warrior II', 2), item(5, 'Nanofiber')] } },
      '/api/doctrines/1': { id: 1, orgKind: 'corp', orgId: 1, orgName: 'C', name: 'D', description: '', canManage: false, fits: [] },
      '/api/doctrines/fits/7/check': { status: 'can_fly', minTrainSeconds: 0, recommendedTrainSeconds: 0, minNeedsOmega: false, clone: 'omega',
        missingMin: [], missingRecommended: [], planMin: [], planRecommended: [], hasQueueScope: true, fetchedAt: 'x', error: null, characters: [] },
      '/api/doctrines/fits/7/stats?skills=pilot': { skills: 'pilot', pilotAvailable: true, stats: null, missing: { 2488: [{ skillId: 3436, name: 'Drones', level: 1, have: 0 }] } },
    });
    const { FitPage } = await import('./FitPage');
    render(<R initialEntries={['/fits/7']}><Routes><Route path="/fits/:fitId" element={<FitPage />} /></Routes></R>);
    expect(await screen.findByText('Optional items')).toBeTruthy();
    await waitFor(() => expect(screen.getByText('Warrior II').closest('li')!.className).toBe('item-blocked'));
    expect(screen.getByText('Nanofiber').closest('li')!.className).toBe('');
    // Grouped by kind, in two columns (no slot layout here: "Modules").
    expect(screen.getByText('Damage Control II').closest('.item-cols')).toBeTruthy();
    expect(screen.getByText('Damage Control II').closest('.item-group')!.querySelector('h5')!.textContent).toBe('Modules');
    const write = vi.fn(() => Promise.resolve());
    Object.assign(navigator, { clipboard: { writeText: write } });
    fireEvent.click(screen.getByRole('button', { name: 'Copy with optional items' }));
    expect(write).toHaveBeenCalledWith('[Rifter, F v2]\nDamage Control II\n\nWarrior II x2\nNanofiber\n');
  });
});

describe('fit list with a dead active token', () => {
  it('shows the alts\' results and no badge for the active character', async () => {
    const { MemoryRouter: R } = await import('react-router-dom');
    const { FitList } = await import('../components/FitList');
    const badge = { status: 'can_fly' as const, minTrainSeconds: 0, recommendedTrainSeconds: 0, minNeedsOmega: false, clone: 'omega' as const };
    render(<R><FitList foldKey="d1" checking={false} showBadges badges={{}}
      fits={[{ id: 7, name: 'Fleet Rifter', role: null, shipTypeId: 587, shipName: 'Rifter' }]}
      check={{ fits: {}, fetchedAt: null, error: 'relogin_needed', characters: [
        { characterId: 1, name: 'Main', active: true, error: 'relogin_needed', fits: {} },
        { characterId: 2, name: 'Alt', active: false, error: null, fits: { 7: badge } },
      ] }} /></R>);
    expect(screen.getByLabelText('Alt: Can fly')).toBeTruthy();
    expect(screen.getByLabelText('Main (Active): skills not readable')).toBeTruthy();
    expect(screen.queryByText('Unknown')).toBeNull();
  });
});

describe('editing levels', () => {
  it('offers recommended levels above the minimum only, and none for a skill at V', async () => {
    const { MemoryRouter: R } = await import('react-router-dom');
    localStorage.setItem('canifly.panels', JSON.stringify({ skills: true }));
    const lvl = (skillId: number, name: string, min: number) => ({ skillId, name, group: 'Gunnery', required: min, min, recommended: null });
    mockApi({
      '/api/doctrines/fits/7': { id: 7, doctrineId: 1, name: 'F', ship: rm(587, 'Rifter'), eft: '[Rifter, F]', items: [], updatedAt: 'x',
        skills: [lvl(1, 'Gunnery', 5), lvl(2, 'Small Projectile Turret', 3)], optional: { eft: '', items: [] },
        doctrine: { name: 'D', canManage: true, roleSuggestions: [] } },
    });
    const { FitPage } = await import('./FitPage');
    render(<R initialEntries={['/fits/7']}><Routes><Route path="/fits/:fitId" element={<FitPage />} /></Routes></R>);
    fireEvent.click(await screen.findByRole('button', { name: 'Edit levels' }));
    const row = (name: string) => screen.getByText(name, { selector: 'td' }).closest('tr')!;
    expect(row('Gunnery').querySelectorAll('select')).toHaveLength(1); // minimum only
    const rec = row('Small Projectile Turret').querySelectorAll('select')[1];
    expect([...rec.options].map((o) => o.textContent)).toEqual(['-', 'IV', 'V']);
    // Raising the minimum to V takes the recommended level away.
    fireEvent.change(rec, { target: { value: '4' } });
    fireEvent.change(row('Small Projectile Turret').querySelectorAll('select')[0], { target: { value: '5' } });
    expect(row('Small Projectile Turret').querySelectorAll('select')).toHaveLength(1);
  });
});

describe('save to EVE', () => {
  it('is hidden unless the install allows it, asks for the permission first, then saves', async () => {
    const { SaveToEve } = await import('../components/SaveToEve');
    const { AuthContext } = await import('../context/AuthContext');
    const user = (canSaveFittings: boolean, scopes: string[]) => ({ id: 1, characterId: 1, characterName: 'P', corpId: 1, allianceId: null,
      siteAdmin: false, managedOrgs: [], scopes, characters: [], canSaveFittings });
    const view = (u: ReturnType<typeof user>) => render(
      <AuthContext.Provider value={{ user: u, loading: false, logout: async () => {} }}><SaveToEve fitId={7} hasOptional granted={false} /></AuthContext.Provider>);

    const off = view(user(false, ['esi-fittings.write_fittings.v1']));
    expect(screen.queryByText('Save to EVE Client')).toBeNull();
    off.unmount();

    const ask = view(user(true, ['esi-skills.read_skills.v1']));
    expect(screen.getByText('Save to EVE Client').getAttribute('href')).toBe('/auth/grant-fittings?returnTo=%2Ffits%2F7');
    ask.unmount();

    const post = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(JSON.stringify({ saved: true, name: 'F', characterName: 'P' }), { status: 200 }));
    view(user(true, ['esi-fittings.write_fittings.v1']));
    fireEvent.click(screen.getByLabelText(/Include optional items/));
    fireEvent.click(screen.getByRole('button', { name: 'Save to EVE Client' }));
    expect(await screen.findByText('Saved as "F" in P\'s fittings.')).toBeTruthy();
    expect(post).toHaveBeenCalledWith('/api/doctrines/fits/7/save-to-eve', expect.objectContaining({ method: 'POST', body: JSON.stringify({ optional: true }) }));
  });
});
