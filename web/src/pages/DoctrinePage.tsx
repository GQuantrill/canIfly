import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { api, ApiError } from '../api/client';
import type { DoctrineDetail, CheckResponse, FitDetail, UnknownLine } from '../api/types';
import { useApi, errorCode } from '../lib/useApi';
import { orgLabel } from '../lib/format';
import { FitList } from '../components/FitList';
import { ApiMessage } from '../components/ApiMessage';
import { ConfirmButton } from '../components/ConfirmButton';
import { History } from '../components/History';
import { LabelInput } from '../components/LabelInput';


/** Paste EFT; shows unrecognised lines and lets the manager save anyway. */
/** The optional items box: item lines a fit may carry, whose skills don't count. */
export function OptionalBox({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const { t } = useTranslation();
  return (
    <>
      <p className="muted small">{t('fit.optional.hint')}</p>
      <textarea className="input eft" rows={4} spellCheck={false} maxLength={5000} aria-label={t('fit.optional.title')}
        value={value} onChange={(e) => onChange(e.target.value)} />
    </>
  );
}

export function EftForm({ submitLabel, onSubmit, withName = false, roleSuggestions, initialOptional = '' }: {
  submitLabel: string;
  /** The optional items box starts with this (replacing a fit keeps its optional items). */
  initialOptional?: string;
  /** Also ask for a name and a role (adding a fit; not when replacing one). */
  withName?: boolean;
  roleSuggestions?: string[];
  onSubmit: (body: { eft: string; optional: string; name?: string; role?: string; acceptUnknown?: boolean }) => Promise<unknown>;
}) {
  const { t } = useTranslation();
  const [eft, setEft] = useState('');
  const [name, setName] = useState('');
  const [role, setRole] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [unknown, setUnknown] = useState<UnknownLine[] | null>(null);
  const [optional, setOptional] = useState(initialOptional);
  const [optionalUnknown, setOptionalUnknown] = useState<UnknownLine[]>([]);

  const send = (acceptUnknown: boolean) => {
    setBusy(true);
    setError(null);
    onSubmit({
      eft,
      optional,
      ...(withName && name.trim() ? { name: name.trim() } : {}),
      ...(withName && role.trim() ? { role: role.trim() } : {}),
      ...(acceptUnknown ? { acceptUnknown } : {}),
    })
      .then(() => { setEft(''); setName(''); setRole(''); setOptional(''); setUnknown(null); setOptionalUnknown([]); setBusy(false); })
      .catch((err) => {
        setBusy(false);
        if (err instanceof ApiError && err.code === 'unknown_lines') {
          const body = err.body as { unknown?: UnknownLine[]; optionalUnknown?: UnknownLine[] };
          setUnknown(body.unknown ?? []);
          setOptionalUnknown(body.optionalUnknown ?? []);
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
      <OptionalBox value={optional} onChange={(v) => { setOptional(v); setUnknown(null); }} />
      {withName && (
        <input className="input" maxLength={100} placeholder={t('fit.nameOptional')} aria-label={t('fit.nameOptional')}
          value={name} onChange={(e) => setName(e.target.value)} />
      )}
      {withName && <LabelInput kind="role" value={role} onChange={setRole} suggestions={roleSuggestions ?? []} />}
      <ApiMessage code={error} />
      {unknown && (
        <div className="warn-box">
          <p>{t('fit.unknownTitle')}</p>
          <ul>{unknown.map((u) => <li key={`${u.lineNo}:${u.text}`}>{t('fit.line', { n: u.lineNo })}: {u.text}</li>)}</ul>
          {optionalUnknown.length > 0 && (
            <>
              <p>{t('fit.optional.title')}</p>
              <ul>{optionalUnknown.map((u) => <li key={`o${u.lineNo}:${u.text}`}>{t('fit.line', { n: u.lineNo })}: {u.text}</li>)}</ul>
            </>
          )}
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
