import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { api } from '../api/client';
import type { DoctrineDetail, CheckResponse, FitDetail } from '../api/types';
import { useApi, errorCode } from '../lib/useApi';
import { orgLabel } from '../lib/format';
import { FitList } from '../components/FitList';
import { ApiMessage } from '../components/ApiMessage';
import { ConfirmButton } from '../components/ConfirmButton';
import { History } from '../components/History';
import { LabelInput } from '../components/LabelInput';
import { EftForm } from '../components/EftForm';

function EditDoctrine({ d, onDone }: { d: DoctrineDetail; onDone: () => void }) {
  const { t } = useTranslation();
  const [name, setName] = useState(d.name);
  const [description, setDescription] = useState(d.description);
  const [category, setCategory] = useState(d.category ?? '');
  const [error, setError] = useState<string | null>(null);
  const save = (e: React.FormEvent) => {
    e.preventDefault();
    api(`/api/doctrines/${d.id}`, { method: 'PATCH', body: JSON.stringify({ name, description, category: category.trim() }) })
      .then(onDone)
      .catch((err) => setError(errorCode(err)));
  };
  return (
    <form className="stack" onSubmit={save}>
      <input className="input" maxLength={100} aria-label={t('doctrine.name')} value={name} onChange={(e) => setName(e.target.value)} />
      <LabelInput kind="group" value={category} onChange={setCategory} suggestions={d.categorySuggestions} />
      <textarea className="input" rows={4} maxLength={4000} aria-label={t('doctrine.description')}
        placeholder={t('doctrine.description')} value={description} onChange={(e) => setDescription(e.target.value)} />
      <ApiMessage code={error} />
      <div className="row">
        <button className="btn" disabled={!name.trim()}>{t('common.save')}</button>
        <button type="button" className="btn" onClick={onDone}>{t('common.cancel')}</button>
      </div>
    </form>
  );
}

export function DoctrinePage() {
  const { t } = useTranslation();
  const { id } = useParams();
  const navigate = useNavigate();
  const doc = useApi<DoctrineDetail & { orgName: string | null }>(`/api/doctrines/${id}`);
  const hasFits = (doc.data?.fits.length ?? 0) > 0;
  const check = useApi<CheckResponse>(hasFits ? `/api/doctrines/check?doctrine=${id}` : null);
  const [editing, setEditing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (doc.error) return <main className="page"><ApiMessage code={doc.error} /><Link to="/">{t('doctrine.back')}</Link></main>;
  if (!doc.data) return <main className="page muted">{t('app.loading')}</main>;
  const d = doc.data;

  const remove = () => api(`/api/doctrines/${d.id}`, { method: 'DELETE' })
    .then(() => navigate('/'))
    .catch((err) => setError(errorCode(err)));
  const addFit = (body: object) => api<FitDetail>(`/api/doctrines/${d.id}/fits`, { method: 'POST', body: JSON.stringify(body) })
    .then(() => { doc.reload(); check.reload(); });

  return (
    <main className="page">
      <Link to="/" className="small">{t('doctrine.back')}</Link>
      {editing ? <EditDoctrine d={d} onDone={() => { setEditing(false); doc.reload(); }} /> : (
        <>
          <h2>{d.name}</h2>
          <p className="muted small">{orgLabel(t, { kind: d.orgKind, id: d.orgId, name: d.orgName })}{d.category && <> &middot; {d.category}</>}</p>
          {d.description && <p className="pre">{d.description}</p>}
          {d.canManage && (
            <div className="row">
              <button className="btn" onClick={() => setEditing(true)}>{t('common.edit')}</button>
              <ConfirmButton label={t('doctrine.delete')} confirmLabel={t('doctrine.confirmDelete')} onConfirm={remove} />
            </div>
          )}
        </>
      )}
      <ApiMessage code={error} />
      <ApiMessage code={check.error ?? check.data?.error ?? null} />

      <h3>{t('doctrine.fits')}</h3>
      {d.fits.length === 0 && <p className="muted">{t('doctrine.noFits')}</p>}
      <FitList foldKey={`d${d.id}`} fits={d.fits.map((f) => ({ id: f.id, name: f.name, role: f.role, shipTypeId: f.ship.typeId, shipName: f.ship.name }))}
        badges={check.data?.fits} checking={check.loading} showBadges={!check.error} check={check.data} />

      {d.canManage && (
        <>
          <h3>{t('doctrine.addFit')}</h3>
          <EftForm submitLabel={t('doctrine.addFitButton')} withName roleSuggestions={d.roleSuggestions} onSubmit={addFit} />
          <h3>{t('history.title')}</h3>
          <History key={d.fits.map((f) => f.updatedAt).join()} doctrineId={d.id} />
        </>
      )}
    </main>
  );
}
