import { useMemo, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { api, ApiError } from '../api/client';
import { nextState, defaultState, statsQuery, readFitParams, writeFitParams, validStates } from '../lib/fitting';
import type { CheckResponse } from '../api/types';
import type { FitCheck, FitDetail, Gap, PlanStep, SkillLevel, FitStatsResponse, BoostChoice, FitLayout, ModuleState, UnknownLine } from '../api/types';
import { groupSkills, useCollapsed } from '../lib/skills';
import { groupItems } from '../lib/items';
import { useApi, errorCode, type ApiState } from '../lib/useApi';
import { formatDuration, levelLabel, shipRender, typeIcon } from '../lib/format';
import { StatusBadge } from '../components/StatusBadge';
import { ApiMessage } from '../components/ApiMessage';
import { ConfirmButton } from '../components/ConfirmButton';
import { SkillGroupHeader } from '../components/SkillGroup';
import { EftForm, OptionalBox, UnknownLines } from '../components/EftForm';
import { CharacterDots } from '../components/CharacterDots';
import { badgesFor, switchCharacter } from '../lib/characters';
import { LabelInput } from '../components/LabelInput';
import { FittingRing } from '../components/FittingRing';
import { FitStats } from '../components/FitStats';
import { Panel } from '../components/Panel';
import { eftWithVersion } from '../lib/eft';
import { SaveToEve } from '../components/SaveToEve';
import { FoldButton } from '../components/FoldButton';
import { usePanel } from '../lib/panels';

function GapTable({ gaps, alpha }: { gaps: Gap[]; alpha: boolean }) {
  const { t, i18n } = useTranslation();
  const { isOpen, toggle } = useCollapsed('gaps');
  return (
    <table className="table">
      <thead>
        <tr><th>{t('fit.skill')}</th><th>{t('fit.you')}</th><th>{t('fit.need')}</th><th>{t('fit.trainTime')}</th><th>{t('fit.queue')}</th></tr>
      </thead>
      {groupSkills(gaps).map(([group, list]) => (
        <tbody key={group}>
          <SkillGroupHeader group={group} count={list.length} open={isOpen(group)} columns={5} onToggle={() => toggle(group)} />
          {isOpen(group) && list.map((g) => (
            <tr key={g.skillId}>
              <td>
                {g.name}{!g.injected && <span className="muted small"> ({t('fit.notInjected')})</span>}
                {alpha && g.needsOmega && <span className="badge badge-omega">{t('status.omega')}</span>}
              </td>
              <td>{levelLabel(g.have)}</td>
              <td>{levelLabel(g.need)}</td>
              <td>{formatDuration(t, g.trainSeconds)}</td>
              <td className="small">{g.queuedFinish ? new Date(g.queuedFinish).toLocaleString(i18n.resolvedLanguage) : ''}</td>
            </tr>
          ))}
        </tbody>
      ))}
    </table>
  );
}

function PilotStatus({ check }: { check: ApiState<FitCheck> }) {
  const { t } = useTranslation();
  // Each gap section folds; remembered in this browser like the panels.
  const [minOpen, toggleMin] = usePanel('gaps-min', true);
  const [recOpen, toggleRec] = usePanel('gaps-rec', true);
  if (check.error) return <ApiMessage code={check.error} />;
  if (!check.data) return <p className="muted">{t('status.checking')}</p>;
  const c = check.data;
  const beyondMin = c.missingRecommended.filter((g) => !c.missingMin.some((m) => m.skillId === g.skillId && m.need >= g.need));
  return (
    <section>
      {c.status === 'missing' && (
        <>
          <h4 className="gap-head gap-head-min">
            <FoldButton open={minOpen} onToggle={toggleMin}>{t('fit.missingMin', { time: formatDuration(t, c.minTrainSeconds) })}</FoldButton>
          </h4>
          {minOpen && <GapTable gaps={c.missingMin} alpha={c.clone === 'alpha'} />}
        </>
      )}
      {beyondMin.length > 0 && (
        <>
          <h4 className="gap-head gap-head-rec">
            <FoldButton open={recOpen} onToggle={toggleRec}>{t('fit.missingRecommended', { time: formatDuration(t, c.recommendedTrainSeconds) })}</FoldButton>
          </h4>
          {recOpen && <GapTable gaps={beyondMin} alpha={c.clone === 'alpha'} />}
        </>
      )}
      {c.status === 'can_fly' && <p className="muted">{t('fit.nothingMissing')}</p>}
      {c.planRecommended.length > 0 && (
        <>
          <div className="row">
            {c.planMin.length > 0 && <CopyButton text={planText(c.planMin)} label={t('fit.plan.copyMin')} />}
            {c.planRecommended.length > c.planMin.length && <CopyButton text={planText(c.planRecommended)} label={t('fit.plan.copyRecommended')} />}
          </div>
          <p className="muted small">{t('fit.plan.hint')}</p>
        </>
      )}
      {!c.hasQueueScope && <p className="muted small">{t('fit.noQueueScope')}</p>}
      <p className="muted small">{t(c.clone === 'alpha' ? 'fit.alphaNote' : 'fit.omegaNote')}</p>
    </section>
  );
}

/** A skill plan as EVE imports it from the clipboard: one "<Skill name> <level>" per line. */
const planText = (steps: PlanStep[]) => `${steps.map((s) => `${s.name} ${s.level}`).join('\n')}\n`;

type Draft = Record<number, { min: number; recommended: number | null }>;


function SkillTable({ fit, canManage, onSaved, gaps }: {
  fit: FitDetail; canManage: boolean; onSaved: () => void;
  /** The pilot's gaps by skill (below minimum, below recommended); null while unknown (no trained counts or highlights then). */
  gaps: { min: Map<number, Gap>; recommended: Map<number, Gap> } | null;
}) {
  const { t } = useTranslation();
  const [draft, setDraft] = useState<Draft | null>(null);
  const [added, setAdded] = useState<SkillLevel[]>([]);
  const [pick, setPick] = useState('');
  const [error, setError] = useState<string | null>(null);
  const skillList = useApi<{ skills: { id: number; name: string; group: string }[] }>(draft ? '/api/fits/skills' : null);
  const { isOpen, toggle } = useCollapsed('skills');

  const rows = [...fit.skills, ...added];
  const groups = groupSkills(rows);
  const value = (s: SkillLevel) => draft?.[s.skillId] ?? { min: s.min, recommended: s.recommended };
  const set = (s: SkillLevel, v: Partial<{ min: number; recommended: number | null }>) =>
    setDraft((d) => {
      const next = { ...value(s), ...v };
      // Recommended is above the minimum or none (so none at all once the minimum is V).
      if (next.recommended !== null && next.recommended <= next.min) next.recommended = null;
      return { ...d, [s.skillId]: next };
    });

  const addPicked = () => {
    const hit = skillList.data?.skills.find((s) => s.name.toLowerCase() === pick.trim().toLowerCase());
    if (!hit || rows.some((r) => r.skillId === hit.id)) return;
    const row: SkillLevel = { skillId: hit.id, name: hit.name, group: hit.group, required: 0, min: 1, recommended: null };
    setAdded((a) => [...a, row]);
    setDraft((d) => ({ ...d, [hit.id]: { min: 1, recommended: null } }));
    setPick('');
  };

  const save = () => {
    const skills = Object.entries(draft ?? {}).map(([skillId, v]) => ({ skillId: Number(skillId), ...v }));
    if (skills.length === 0) { setDraft(null); return; }
    setError(null);
    api(`/api/doctrines/fits/${fit.id}/skills`, { method: 'PUT', body: JSON.stringify({ skills }) })
      .then(() => { setDraft(null); setAdded([]); onSaved(); })
      .catch((err) => setError(errorCode(err)));
  };

  const levels = (from: number) => [0, 1, 2, 3, 4, 5].filter((n) => n >= from);
  return (
    <section>
      <table className="table">
        <thead>
          <tr><th>{t('fit.skill')}</th><th>{t('fit.minimum')}</th><th>{t('fit.recommended')}</th></tr>
        </thead>
        {groups.map(([group, skills]) => {
          const open = isOpen(group);
          return (
            <tbody key={group}>
              <SkillGroupHeader group={group} count={skills.length} open={open} columns={3} onToggle={() => toggle(group)}
                trained={gaps ? skills.filter((s) => !gaps.min.has(s.skillId)).length : undefined} />
              {open && skills.map((s) => {
                const v = value(s);
                // Below the minimum: red; below only the recommended level: amber.
                const gap = gaps?.min.get(s.skillId) ?? gaps?.recommended.get(s.skillId);
                const rowClass = gaps?.min.has(s.skillId) ? 'skill-unmet' : gap ? 'skill-below-rec' : undefined;
                return (
                  <tr key={s.skillId} className={rowClass}>
                    <td>
                      {s.name}{s.required === 0 && <span className="muted small"> ({t('fit.addedByManager')})</span>}
                      {gap && <span className="small skill-have"> ({gap.injected ? t('fit.youHave', { level: levelLabel(gap.have) }) : t('fit.notInjected')})</span>}
                    </td>
                    <td>
                      {draft ? (
                        <select className="select" aria-label={t('fit.minimum')} value={v.min}
                          onChange={(e) => set(s, { min: Number(e.target.value) })}>
                          {levels(s.required).map((n) => <option key={n} value={n}>{levelLabel(n)}</option>)}
                        </select>
                      ) : v.min > 0 ? levelLabel(v.min) : ''}
                    </td>
                    <td>
                      {draft ? (v.min < 5 && (
                        <select className="select" aria-label={t('fit.recommended')} value={v.recommended ?? ''}
                          onChange={(e) => set(s, { recommended: e.target.value === '' ? null : Number(e.target.value) })}>
                          <option value="">-</option>
                          {levels(v.min + 1).map((n) => <option key={n} value={n}>{levelLabel(n)}</option>)}
                        </select>
                      )) : v.recommended ? levelLabel(v.recommended) : ''}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          );
        })}
      </table>
      {canManage && !draft && (
        <div className="row"><button className="btn" onClick={() => setDraft({})}>{t('fit.editLevels')}</button></div>
      )}
      {draft && (
        <>
          <p className="muted small">{t('fit.levelsHint')}</p>
          <div className="row">
            <input className="input" list="skill-names" placeholder={t('fit.addSkill')} aria-label={t('fit.addSkill')}
              value={pick} onChange={(e) => setPick(e.target.value)} />
            <datalist id="skill-names">{skillList.data?.skills.map((s) => <option key={s.id} value={s.name} />)}</datalist>
            <button type="button" className="btn" onClick={addPicked} disabled={!pick.trim()}>{t('fit.add')}</button>
          </div>
          <ApiMessage code={error} />
          <div className="row">
            <button className="btn" onClick={save}>{t('common.save')}</button>
            <button className="btn" onClick={() => { setDraft(null); setAdded([]); setError(null); }}>{t('common.cancel')}</button>
          </div>
        </>
      )}
    </section>
  );
}

/** Items grouped by kind (racks, charges, drones...), in two columns; ones in cannotUse are marked. */
function ItemList({ items, layout, cannotUse }: { items: FitDetail['items']; layout: FitLayout | null; cannotUse?: Set<number> }) {
  const { t } = useTranslation();
  return (
    <div className="item-cols">
      {groupItems(items, layout).map(([group, list]) => (
        <div key={group} className="item-group">
          <h5 className="item-group-head">{t(`fit.itemGroup.${group}`)}</h5>
          <ul className="item-list">
            {list.map((i) => {
              const blocked = cannotUse?.has(i.typeId) ?? false;
              return (
                <li key={i.typeId} className={blocked ? 'item-blocked' : undefined}>
                  <img className="type-icon" alt="" loading="lazy" src={typeIcon(i.typeId)} />
                  {i.name}{i.qty > 1 && <span className="muted"> x{i.qty}</span>}
                  {blocked && <span className="badge badge-missing">{t('fit.cannotUse')}</span>}
                </li>
              );
            })}
          </ul>
        </div>
      ))}
    </div>
  );
}

/** Managers edit the optional items on their own, without replacing the fit. */
function OptionalEditor({ fitId, value, onSaved }: { fitId: number; value: string; onSaved: () => void }) {
  const { t } = useTranslation();
  const [draft, setDraft] = useState<string | null>(null);
  const [unknown, setUnknown] = useState<UnknownLine[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  if (draft === null) return <button className="btn" onClick={() => setDraft(value)}>{t('fit.optional.edit')}</button>;
  const save = (acceptUnknown: boolean) => {
    setError(null);
    api(`/api/doctrines/fits/${fitId}`, { method: 'PUT', body: JSON.stringify({ optional: draft, ...(acceptUnknown ? { acceptUnknown } : {}) }) })
      .then(() => { setDraft(null); setUnknown(null); onSaved(); })
      .catch((err) => {
        if (err instanceof ApiError && err.code === 'unknown_lines') {
          setUnknown((err.body as { optionalUnknown?: UnknownLine[] }).optionalUnknown ?? []);
          return;
        }
        setError(errorCode(err));
      });
  };
  return (
    <div className="eft-form">
      <OptionalBox value={draft} onChange={(v) => { setDraft(v); setUnknown(null); }} />
      <ApiMessage code={error} />
      {unknown && <UnknownLines unknown={[]} optionalUnknown={unknown} onSaveAnyway={() => save(true)} />}
      <div className="row">
        <button className="btn" onClick={() => save(false)}>{t('common.save')}</button>
        <button className="btn" onClick={() => { setDraft(null); setUnknown(null); setError(null); }}>{t('common.cancel')}</button>
      </div>
    </div>
  );
}

function CopyButton({ text, label }: { text: string; label?: string }) {
  const { t } = useTranslation();
  const [done, setDone] = useState(false);
  return (
    <button className="btn" onClick={() => {
      void navigator.clipboard.writeText(text).then(() => { setDone(true); setTimeout(() => setDone(false), 2000); });
    }}>{done ? t('fit.copied') : label ?? t('fit.copy')}</button>
  );
}

export function FitPage() {
  const { t, i18n } = useTranslation();
  const { fitId } = useParams();
  const navigate = useNavigate();
  const fit = useApi<FitDetail>(`/api/doctrines/fits/${fitId}`);
  const [mode, setMode] = useState<'view' | 'rename' | 'replace'>('view');
  const [name, setName] = useState('');
  const [role, setRole] = useState('');
  const [error, setError] = useState<string | null>(null);
  const check = useApi<FitCheck>(`/api/doctrines/fits/${fitId}/check`);
  // Every character's badge, from the account-wide check: it still answers
  // when the active character's own skills can't be read.
  const account = useApi<CheckResponse>(`/api/doctrines/check?fit=${fitId}`);
  const [statSkills, setStatSkills] = useState<'pilot' | 'all5'>('pilot');
  // Module states and boosts live in the address, so a reload or a shared link keeps them.
  const [params, setParams] = useSearchParams();
  const fromAddress = useMemo(() => readFitParams(params), [params]);
  const { boosts } = fromAddress;
  const states = validStates(fit.data?.layout ?? null, fromAddress.states);
  const setStates = (next: Record<string, ModuleState> | ((s: Record<string, ModuleState>) => Record<string, ModuleState>)) =>
    setParams(writeFitParams(typeof next === 'function' ? next(states) : next, boosts), { replace: true });
  const setBoosts = (b: BoostChoice) => setParams(writeFitParams(states, b), { replace: true });
  // Waits for the fit: its layout decides which states from the address count.
  const stats = useApi<FitStatsResponse>(fit.data ? `/api/doctrines/fits/${fitId}/stats?skills=${statSkills}${statsQuery(states, boosts)}` : null);

  const items = useMemo(() => fit.data?.items ?? [], [fit.data]);
  if (fit.error) return <main className="page"><ApiMessage code={fit.error} /><Link to="/">{t('doctrine.back')}</Link></main>;
  if (!fit.data) return <main className="page muted">{t('app.loading')}</main>;
  const f = fit.data;
  const nf = (n: number) => new Intl.NumberFormat(i18n.resolvedLanguage, { maximumFractionDigits: 0 }).format(n);
  const canManage = f.doctrine?.canManage ?? false;
  const refresh = () => { fit.reload(); stats.reload(); check.reload(); account.reload(); };

  // Click a module in the ring: step its state; back at its default it drops out of the query.
  const cycleState = (layout: FitLayout, key: string) => {
    const m = Object.values(layout.modules).flat().find((x) => x?.key === key);
    if (!m) return;
    setStates((s) => {
      const next = nextState(m, s[key] ?? defaultState(m));
      const copy = { ...s };
      if (next === defaultState(m)) delete copy[key]; else copy[key] = next;
      return copy;
    });
  };

  const rename = (e: React.FormEvent) => {
    e.preventDefault();
    api(`/api/doctrines/fits/${f.id}`, { method: 'PUT', body: JSON.stringify({ name, role: role.trim() }) })
      .then(() => { setMode('view'); refresh(); })
      .catch((err) => setError(errorCode(err)));
  };
  const replace = (body: object) => api(`/api/doctrines/fits/${f.id}`, { method: 'PUT', body: JSON.stringify(body) })
    .then(() => { setMode('view'); refresh(); });
  const remove = () => api(`/api/doctrines/fits/${f.id}`, { method: 'DELETE' })
    .then(() => navigate(`/doctrines/${f.doctrineId}`))
    .catch((err) => setError(errorCode(err)));

  return (
    <main className="page">
      <Link to={`/doctrines/${f.doctrineId}`} className="fit-doctrine">{f.doctrine?.name ?? t('doctrine.backToDoctrine')}</Link>
      <div className="fit-title">
        <img className="type-icon-lg" alt="" src={typeIcon(f.ship.typeId, 64)} />
        <div className="fit-title-text">
          {mode === 'rename' ? (
            <form className="row" onSubmit={rename}>
              <input className="input" maxLength={100} aria-label={t('fit.name')} value={name} onChange={(e) => setName(e.target.value)} />
              <LabelInput kind="role" value={role} onChange={setRole} suggestions={f.doctrine?.roleSuggestions ?? []} />
              <button className="btn" disabled={!name.trim()}>{t('common.save')}</button>
              <button type="button" className="btn" onClick={() => setMode('view')}>{t('common.cancel')}</button>
            </form>
          ) : <h2>{f.name} <span className="fit-version">v{f.version}</span></h2>}
          <p className="muted">{f.ship.name}{f.role && <> &middot; {f.role}</>}</p>
        </div>
        <div className="fit-title-status">
          {check.data ? <StatusBadge badge={check.data} detail={false} />
            : !check.error && <span className="muted small">{t('status.checking')}</span>}
          {(account.data?.characters.length ?? 0) > 1 && (
            <CharacterDots characters={badgesFor(account.data, f.id)} onPick={(id) => { setError(null); switchCharacter(id).catch((err) => setError(errorCode(err))); }} />
          )}
        </div>
        {mode === 'view' && (
          <div className="row fit-title-actions">
            {canManage && <>
              <button className="btn" onClick={() => { setName(f.name); setRole(f.role ?? ''); setMode('rename'); }}>{t('common.edit')}</button>
              <button className="btn" onClick={() => setMode('replace')}>{t('fit.replace')}</button>
              <ConfirmButton label={t('fit.delete')} confirmLabel={t('fit.confirmDelete')} onConfirm={remove} />
            </>}
          </div>
        )}
      </div>
      <ApiMessage code={error} />
      {mode === 'replace' && (
        <>
          <p className="muted small">{t('fit.replaceHint')}</p>
          <EftForm submitLabel={t('fit.replace')} onSubmit={replace} initialOptional={f.optional.eft} />
          <button className="btn" onClick={() => setMode('view')}>{t('common.cancel')}</button>
        </>
      )}

      <Panel id="fitting" title={t('fit.section.fitting')}
        summary={stats.data?.stats && t('fit.section.fittingSummary', {
          dps: nf(stats.data.stats.offense.weaponDps + stats.data.stats.offense.droneDps + stats.data.stats.offense.fighterDps),
          ehp: nf(stats.data.stats.defense.ehp),
        })}>
      <div className="fit-head">
        {f.layout
          ? <FittingRing shipTypeId={f.ship.typeId} shipName={f.ship.name} layout={f.layout} missing={stats.data?.missing}
              states={states} onCycle={(key) => cycleState(f.layout!, key)} />
          : <img className="ship-render" alt="" src={shipRender(f.ship.typeId, 128)} />}
        <div className="fit-head-main">
          {stats.error ? <ApiMessage code={stats.error} />
            : <FitStats data={stats.data} skills={stats.data?.skills ?? statSkills} onSkills={setStatSkills}
                boosts={boosts} onBoosts={setBoosts} statesChanged={Object.keys(states).length > 0} onResetStates={() => setStates({})} />}
        </div>
      </div>
      </Panel>

      <Panel id="missing" title={t('fit.section.missing')}
        summary={check.data && (check.data.status === 'missing'
          ? <span className="group-short">{formatDuration(t, check.data.minTrainSeconds)}</span>
          : t(`status.${check.data.status}`))}>
        <PilotStatus check={check} />
      </Panel>

      <Panel id="skills" title={t('fit.section.skills')}
        summary={check.data && f.skills.length > 0 && t('fit.trainedOf', {
          trained: f.skills.filter((s) => !check.data!.missingMin.some((g) => g.skillId === s.skillId)).length,
          total: f.skills.length,
        })}>
        <h4>{t('fit.skills')}</h4>
        {f.skills.length === 0 && !canManage ? <p className="muted">{t('fit.noSkills')}</p>
          : <SkillTable key={f.updatedAt} fit={f} canManage={canManage} onSaved={refresh}
            gaps={check.data ? {
              min: new Map(check.data.missingMin.map((g) => [g.skillId, g])),
              recommended: new Map(check.data.missingRecommended.map((g) => [g.skillId, g])),
            } : null} />}
      </Panel>

      <Panel id="items" title={t('fit.section.items')} defaultOpen={false} summary={t('fit.section.itemsSummary', { count: items.length })}>
      <ItemList items={items} layout={f.layout} />

      {(f.optional.items.length > 0 || canManage) && (
        <>
          <h4>{t('fit.optional.title')}</h4>
          {f.optional.items.length > 0
            ? <ItemList items={f.optional.items} layout={null} cannotUse={new Set(Object.keys(stats.data?.missing ?? {}).map(Number))} />
            : <p className="muted small">{t('fit.optional.none')}</p>}
          <p className="muted small">{t('fit.optional.note')}</p>
          {canManage && <OptionalEditor fitId={f.id} value={f.optional.eft} onSaved={refresh} />}
        </>
      )}

      </Panel>

      <Panel id="eft" title={t('fit.section.eft')} defaultOpen={false} openNow={params.has('granted') || params.has('grant_error')}>
      <pre className="eft-view">{eftWithVersion(f.eft, f.name, f.version)}</pre>
      <div className="row">
        <CopyButton text={eftWithVersion(f.eft, f.name, f.version)} />
        {f.optional.eft.trim() && <CopyButton text={`${eftWithVersion(f.eft, f.name, f.version).trimEnd()}\n\n${f.optional.eft.trim()}\n`} label={t('fit.copyWithOptional')} />}
        <SaveToEve fitId={f.id} hasOptional={f.optional.items.length > 0} granted={params.get('granted') === '1'} grantFailed={params.get('grant_error') === '1'} />
      </div>
      </Panel>
    </main>
  );
}
