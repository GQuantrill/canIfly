import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { api, ApiError } from '../api/client';
import type { DoctrineDetail, FitBadge, FitDetail, UnknownLine } from '../api/types';
import { useApi, errorCode } from '../lib/useApi';
import { orgLabel, typeIcon } from '../lib/format';
import { StatusBadge } from '../components/StatusBadge';
import { ApiMessage } from '../components/ApiMessage';
import { ConfirmButton } from '../components/ConfirmButton';
import { History } from '../components/History';

interface CheckResponse { fits: Record<string, FitBadge> }

/** Paste EFT; shows unrecognised lines and lets the manager save anyway. */
export function EftForm({ submitLabel, onSubmit, withName = false }: {
  submitLabel: string;
  withName?: boolean;
  onSubmit: (body: { eft: string; name?: string; acceptUnknown?: boolean }) => Promise<unknown>;
}) {
  const { t } = useTranslation();
  const [eft, setEft] = useState('');
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [unknown, setUnknown] = useState<UnknownLine[] | null>(null);

  const send = (acceptUnknown: boolean) => {
    setBusy(true);
    setError(null);
    onSubmit({ eft, ...(withName && name.trim() ? { name: name.trim() } : {}), ...(acceptUnknown ? { acceptUnknown } : {}) })
      .then(() => { setEft(''); setName(''); setUnknown(null); setBusy(false); })
      .catch((err) => {
        setBusy(false);
        if (err instanceof ApiError && err.code === 'unknown_lines') {
          setUnknown((err.body as { unknown?: UnknownLine[] }).unknown ?? []);
          return;
        }
        setError(errorCode(err));
      });
  };

  return (
    <form className="eft-form" onSubmit={(e) => { e.preventDefault(); send(false); }}>
      <p className="muted small">{t('fit.pasteHint')}</p>
      <textarea className="input eft" rows={12} spellCheck={false} aria-label={t('fit.eft')}
        value={eft} onChange={(e) => { setEft(e.target.value); setUnknown(null); }} />
      {withName && (
        <input className="input" maxLength={100} placeholder={t('fit.nameOptional')} aria-label={t('fit.nameOptional')}
          value={name} onChange={(e) => setName(e.target.value)} />
      )}
      <ApiMessage code={error} />
      {unknown && (
        <div className="warn-box">
          <p>{t('fit.unknownTitle')}</p>
          <ul>{unknown.map((u) => <li key={`${u.lineNo}:${u.text}`}>{t('fit.line', { n: u.lineNo })}: {u.text}</li>)}</ul>
          <p className="muted small">{t('fit.unknownHint')}</p>
          <button type="button" className="btn" disabled={busy} onClick={() => send(true)}>{t('fit.saveAnyway')}</button>
        </div>
      )}
      <div className="row">
        <button className="btn" disabled={busy || !eft.trim()}>{submitLabel}</button>
      </div>
    </form>
  );
}

function EditDoctrine({ d, onDone }: { d: DoctrineDetail; onDone: () => void }) {
  const { t } = useTranslation();
  const [name, setName] = useState(d.name);
  const [description, setDescription] = useState(d.description);
  const [error, setError] = useState<string | null>(null);
  const save = (e: React.FormEvent) => {
    e.preventDefault();
    api(`/api/doctrines/${d.id}`, { method: 'PATCH', body: JSON.stringify({ name, description }) })
      .then(onDone)
      .catch((err) => setError(errorCode(err)));
  };
  return (
    <form className="stack" onSubmit={save}>
      <input className="input" maxLength={100} aria-label={t('doctrine.name')} value={name} onChange={(e) => setName(e.target.value)} />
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
  const check = useApi<CheckResponse>(hasFits ? '/api/doctrines/check' : null);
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
          <p className="muted small">{orgLabel(t, { kind: d.orgKind, id: d.orgId, name: d.orgName })}</p>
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
      {check.error && <ApiMessage code={check.error} />}

      <h3>{t('doctrine.fits')}</h3>
      {d.fits.length === 0 && <p className="muted">{t('doctrine.noFits')}</p>}
      <ul className="fit-list">
        {d.fits.map((f) => (
          <li key={f.id}>
            <img className="type-icon" alt="" src={typeIcon(f.ship.typeId)} />
            <Link to={`/fits/${f.id}`}>{f.name}</Link>
            <span className="muted small">{f.ship.name}</span>
            <span className="spacer" />
            {check.loading ? <span className="muted small">{t('status.checking')}</span>
              : !check.error && <StatusBadge badge={check.data?.fits[f.id]} />}
          </li>
        ))}
      </ul>

      {d.canManage && (
        <>
          <h3>{t('doctrine.addFit')}</h3>
          <EftForm submitLabel={t('doctrine.addFitButton')} withName onSubmit={addFit} />
          <h3>{t('history.title')}</h3>
          <History key={d.fits.map((f) => f.updatedAt).join()} doctrineId={d.id} />
        </>
      )}
    </main>
  );
}
