import { useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { api } from '../api/client';
import type { CheckResponse, DoctrineSummary, FitSummary, OrgInfo } from '../api/types';
import { useApi, errorCode, type ApiState } from '../lib/useApi';
import { orgLabel } from '../lib/format';
import { FitList } from '../components/FitList';
import { FoldHeading } from '../components/FoldHeading';
import { FoldButton } from '../components/FoldButton';
import { searchDoctrines, searchWords } from '../lib/search';
import { anyCanFly } from '../lib/characters';
import { useCollapsed } from '../lib/skills';
import { LabelInput } from '../components/LabelInput';
import { groupRuns, hasLabels } from '../lib/roles';
import { ApiMessage } from '../components/ApiMessage';

interface ListResponse { orgs: OrgInfo[]; doctrines: DoctrineSummary[] }

function NewDoctrine({ org, groups, onCreated }: { org: OrgInfo; groups: string[]; onCreated: (id: number) => void }) {
  const { t } = useTranslation();
  const [name, setName] = useState('');
  const [category, setCategory] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    api<{ id: number }>('/api/doctrines', { method: 'POST', body: JSON.stringify({ orgKind: org.kind, orgId: org.id, name, ...(category.trim() ? { category: category.trim() } : {}) }) })
      .then((r) => onCreated(r.id))
      .catch((err) => { setError(errorCode(err)); setBusy(false); });
  };
  return (
    <form className="row" onSubmit={submit}>
      <input className="input" maxLength={100} placeholder={t('doctrines.newName')} aria-label={t('doctrines.newName')}
        value={name} onChange={(e) => setName(e.target.value)} />
      <LabelInput kind="group" value={category} onChange={setCategory} suggestions={groups} />
      <button className="btn" disabled={busy || !name.trim()}>{t('doctrines.create')}</button>
      <ApiMessage code={error} />
    </form>
  );
}

/** One doctrine: folded to its name and counts; open, its fits. */
function DoctrineCard({ d, fits, open, onToggle, check, searching }: {
  d: DoctrineSummary;
  /** The fits to list (a search may show only some). */
  fits: FitSummary[];
  open: boolean;
  onToggle: () => void;
  check: ApiState<CheckResponse>;
  searching: boolean;
}) {
  const { t } = useTranslation();
  // Counted for the whole account: a fit any of the pilot's characters can fly.
  const flyable = d.fits.some((f) => anyCanFly(check.data, f.id) !== null)
    ? d.fits.filter((f) => anyCanFly(check.data, f.id)).length : null;
  return (
    <div className="card">
      <div className="card-head">
        {d.fits.length > 0 && (
          <FoldButton open={open} onToggle={onToggle}><span className="sr-only">{t('doctrines.showFits', { name: d.name })}</span></FoldButton>
        )}
        <Link to={`/doctrines/${d.id}`} className="card-title">{d.name}</Link>
        <span className="muted small">{t('doctrines.fitCount', { count: d.fits.length })}</span>
        {flyable !== null && d.fits.length > 0 && (
          <span className={`small ${flyable === d.fits.length ? 'group-done' : 'muted'}`}>{t('doctrines.canFlyCount', { flyable, total: d.fits.length })}</span>
        )}
      </div>
      {open && d.description && <p className="muted small pre">{d.description}</p>}
      {open && fits.length > 0 && (
        <FitList foldKey={`d${d.id}`} fits={fits} badges={check.data?.fits} checking={check.loading} showBadges={!check.error} check={check.data}
          forceOpen={searching} />
      )}
    </div>
  );
}

/** An org's doctrines, under group headings when any doctrine has a group. While searching, everything found is open. */
function DoctrineCards({ found, check, foldKey, searching }: {
  found: { doctrine: DoctrineSummary; fits: FitSummary[] }[];
  foldKey: string;
  check: ApiState<CheckResponse>;
  searching: boolean;
}) {
  const { t } = useTranslation();
  const runs = groupRuns(found, (r) => r.doctrine.category);
  const headed = hasLabels(runs);
  const groups = useCollapsed('groups');
  const cards = useCollapsed('doctrines');
  const key = (g: string | null) => `${foldKey}:${g ?? ''}`;
  return (
    <>
      {runs.map(([group, list]) => {
        const groupOpen = searching || groups.isOpen(key(group));
        return (
          <div key={group ?? ''} className="doctrine-group">
            {headed && <FoldHeading className="doctrine-group-head" label={group ?? t('doctrine.noGroup')} count={list.length}
              open={groupOpen} onToggle={() => groups.toggle(key(group))} />}
            {(!headed || groupOpen) && list.map(({ doctrine: d, fits }) => (
              <DoctrineCard key={d.id} d={d} fits={fits} check={check} searching={searching}
                open={searching || cards.isOpen(String(d.id))} onToggle={() => cards.toggle(String(d.id))} />
            ))}
          </div>
        );
      })}
    </>
  );
}

export function Doctrines() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const list = useApi<ListResponse>('/api/doctrines');
  const [params, setParams] = useSearchParams();
  const query = params.get('q') ?? '';
  const words = searchWords(query);
  const setQuery = (q: string) => setParams(q ? { q } : {}, { replace: true });
  const hasFits = (list.data?.doctrines ?? []).some((d) => d.fits.length > 0);
  const check = useApi<CheckResponse>(hasFits ? '/api/doctrines/check' : null);

  if (list.error) return <main className="page"><ApiMessage code={list.error} /></main>;
  if (!list.data) return <main className="page muted">{t('app.loading')}</main>;
  const { orgs, doctrines } = list.data;

  return (
    <main className="page">
      <h2>{t('doctrines.title')}</h2>
      {doctrines.length > 0 && (
        <input className="input doctrine-search" type="search" maxLength={100} value={query} onChange={(e) => setQuery(e.target.value)}
          placeholder={t('doctrines.search')} aria-label={t('doctrines.search')} />
      )}
      <ApiMessage code={check.error ?? check.data?.error ?? null} />
      {orgs.length === 0 && <p className="muted">{t('doctrines.noOrg')}</p>}
      {orgs.map((org) => {
        const mine = doctrines.filter((d) => d.orgKind === org.kind && d.orgId === org.id);
        const found = searchDoctrines(mine, words);
        return (
          <section key={`${org.kind}:${org.id}`} className="org">
            <h3>{orgLabel(t, org)}</h3>
            {org.canManage && <NewDoctrine org={org} groups={[...new Set(mine.flatMap((d) => (d.category ? [d.category] : [])))].sort()} onCreated={(id) => navigate(`/doctrines/${id}`)} />}
            {mine.length === 0 && <p className="muted">{t('doctrines.empty')}</p>}
            {mine.length > 0 && found.length === 0 && <p className="muted">{t('doctrines.noMatches')}</p>}
            <DoctrineCards found={found} check={check} foldKey={`${org.kind}:${org.id}`} searching={words.length > 0} />
          </section>
        );
      })}
    </main>
  );
}
