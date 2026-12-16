import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { api } from '../api/client';
import type { DoctrineSummary, FitBadge, OrgInfo } from '../api/types';
import { useApi, errorCode, type ApiState } from '../lib/useApi';
import { orgLabel } from '../lib/format';
import { FitList } from '../components/FitList';
import { FoldHeading } from '../components/FoldHeading';
import { useCollapsed } from '../lib/skills';
import { LabelInput } from '../components/LabelInput';
import { groupRuns, hasLabels } from '../lib/roles';
import { ApiMessage } from '../components/ApiMessage';

interface ListResponse { orgs: OrgInfo[]; doctrines: DoctrineSummary[] }
interface CheckResponse { fits: Record<string, FitBadge>; fetchedAt: string | null }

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

/** An org's doctrines, under group headings when any doctrine has a group. */
function DoctrineCards({ doctrines, check, foldKey }: {
  doctrines: DoctrineSummary[];
  foldKey: string;
  check: ApiState<CheckResponse>;
}) {
  const { t } = useTranslation();
  const runs = groupRuns(doctrines, (d) => d.category);
  const headed = hasLabels(runs);
  const { isOpen, toggle } = useCollapsed('groups');
  const key = (g: string | null) => `${foldKey}:${g ?? ''}`;
  return (
    <>
      {runs.map(([group, list]) => (
        <div key={group ?? ''} className="doctrine-group">
          {headed && <FoldHeading className="doctrine-group-head" label={group ?? t('doctrine.noGroup')} count={list.length}
            open={isOpen(key(group))} onToggle={() => toggle(key(group))} />}
          {(!headed || isOpen(key(group))) && list.map((d) => (
            <div key={d.id} className="card">
              <div className="card-head">
                <Link to={`/doctrines/${d.id}`} className="card-title">{d.name}</Link>
                <span className="muted small">{t('doctrines.fitCount', { count: d.fits.length })}</span>
              </div>
              {d.description && <p className="muted small pre">{d.description}</p>}
              {d.fits.length > 0 && (
                <FitList foldKey={`d${d.id}`} fits={d.fits} badges={check.data?.fits} checking={check.loading} showBadges={!check.error} />
              )}
            </div>
          ))}
        </div>
      ))}
    </>
  );
}

export function Doctrines() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const list = useApi<ListResponse>('/api/doctrines');
  const hasFits = (list.data?.doctrines ?? []).some((d) => d.fits.length > 0);
  const check = useApi<CheckResponse>(hasFits ? '/api/doctrines/check' : null);

  if (list.error) return <main className="page"><ApiMessage code={list.error} /></main>;
  if (!list.data) return <main className="page muted">{t('app.loading')}</main>;
  const { orgs, doctrines } = list.data;

  return (
    <main className="page">
      <h2>{t('doctrines.title')}</h2>
      {check.error && <ApiMessage code={check.error} />}
      {orgs.length === 0 && <p className="muted">{t('doctrines.noOrg')}</p>}
      {orgs.map((org) => {
        const mine = doctrines.filter((d) => d.orgKind === org.kind && d.orgId === org.id);
        return (
          <section key={`${org.kind}:${org.id}`} className="org">
            <h3>{orgLabel(t, org)}</h3>
            {org.canManage && <NewDoctrine org={org} groups={[...new Set(mine.flatMap((d) => (d.category ? [d.category] : [])))].sort()} onCreated={(id) => navigate(`/doctrines/${id}`)} />}
            {mine.length === 0 && <p className="muted">{t('doctrines.empty')}</p>}
            <DoctrineCards doctrines={mine} check={check} foldKey={`${org.kind}:${org.id}`} />
          </section>
        );
      })}
    </main>
  );
}
