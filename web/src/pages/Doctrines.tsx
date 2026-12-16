import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { api } from '../api/client';
import type { DoctrineSummary, FitBadge, OrgInfo } from '../api/types';
import { useApi, errorCode } from '../lib/useApi';
import { orgLabel, typeIcon } from '../lib/format';
import { StatusBadge } from '../components/StatusBadge';
import { ApiMessage } from '../components/ApiMessage';

interface ListResponse { orgs: OrgInfo[]; doctrines: DoctrineSummary[] }
interface CheckResponse { fits: Record<string, FitBadge>; fetchedAt: string | null }

function NewDoctrine({ org, onCreated }: { org: OrgInfo; onCreated: (id: number) => void }) {
  const { t } = useTranslation();
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    api<{ id: number }>('/api/doctrines', { method: 'POST', body: JSON.stringify({ orgKind: org.kind, orgId: org.id, name }) })
      .then((r) => onCreated(r.id))
      .catch((err) => { setError(errorCode(err)); setBusy(false); });
  };
  return (
    <form className="row" onSubmit={submit}>
      <input className="input" maxLength={100} placeholder={t('doctrines.newName')} aria-label={t('doctrines.newName')}
        value={name} onChange={(e) => setName(e.target.value)} />
      <button className="btn" disabled={busy || !name.trim()}>{t('doctrines.create')}</button>
      <ApiMessage code={error} />
    </form>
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
            {org.canManage && <NewDoctrine org={org} onCreated={(id) => navigate(`/doctrines/${id}`)} />}
            {mine.length === 0 && <p className="muted">{t('doctrines.empty')}</p>}
            {mine.map((d) => (
              <div key={d.id} className="card">
                <div className="card-head">
                  <Link to={`/doctrines/${d.id}`} className="card-title">{d.name}</Link>
                  <span className="muted small">{t('doctrines.fitCount', { count: d.fits.length })}</span>
                </div>
                {d.description && <p className="muted small pre">{d.description}</p>}
                {d.fits.length > 0 && (
                  <ul className="fit-list">
                    {d.fits.map((f) => (
                      <li key={f.id}>
                        <img className="type-icon" alt="" src={typeIcon(f.shipTypeId)} />
                        <Link to={`/fits/${f.id}`}>{f.name}</Link>
                        <span className="muted small">{f.shipName}</span>
                        <span className="spacer" />
                        {check.loading ? <span className="muted small">{t('status.checking')}</span>
                          : !check.error && <StatusBadge badge={check.data?.fits[f.id]} />}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            ))}
          </section>
        );
      })}
    </main>
  );
}
