import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '../api/client';
import { useApi, errorCode } from '../lib/useApi';
import { ApiMessage } from '../components/ApiMessage';

interface AdminUser {
  id: number;
  characterId: number;
  characterName: string;
  corpId: number | null;
  allianceId: number | null;
  siteAdmin: boolean;
  blocked: boolean;
  lastLoginAt: string | null;
}

interface Manager {
  orgKind: 'corp' | 'alliance';
  orgId: string;
  characterId: string;
  characterName: string | null;
}

interface SdeStatus {
  version: string | null;
  importedAt: string | null;
  lastCheck: { at: string; result: 'updated' | 'unchanged' | 'unreachable' | 'locked' | 'error' } | null;
  running: boolean;
  autoUpdate: boolean;
  checkUtc: string;
}

function SdePanel() {
  const { t, i18n } = useTranslation();
  const sde = useApi<SdeStatus>('/api/admin/sde');
  const [error, setError] = useState<string | null>(null);
  const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString(i18n.resolvedLanguage) : '-');
  const checkNow = () => {
    setError(null);
    api('/api/admin/sde/check', { method: 'POST' })
      .then(() => setTimeout(sde.reload, 3000))
      .catch((err) => setError(errorCode(err)));
  };
  if (sde.error) return <ApiMessage code={sde.error} />;
  if (!sde.data) return <p className="muted">{t('app.loading')}</p>;
  const s = sde.data;
  return (
    <>
      <div className="kv">
        <span className="muted">{t('admin.sdeBuild')}</span><span>{s.version ?? t('admin.sdeNone')}</span>
        <span className="muted">{t('admin.sdeImported')}</span><span>{when(s.importedAt)}</span>
        <span className="muted">{t('admin.sdeLastCheck')}</span>
        <span>{s.running ? t('admin.sdeRunning') : s.lastCheck ? `${when(s.lastCheck.at)}: ${t(`admin.sdeResult.${s.lastCheck.result}`)}` : t('admin.sdeNotYet')}</span>
        <span className="muted">{t('admin.sdeSchedule')}</span>
        <span>{s.autoUpdate ? t('admin.sdeDaily', { time: s.checkUtc }) : t('admin.sdeOff')}</span>
      </div>
      <div className="row">
        <button className="btn" disabled={s.running} onClick={checkNow}>{t('admin.sdeCheckNow')}</button>
        <button className="btn" onClick={sde.reload}>{t('admin.refresh')}</button>
      </div>
      <ApiMessage code={error} />
    </>
  );
}

const fetchAll = () => Promise.all([
  api<{ users: AdminUser[] }>('/api/admin/users'),
  api<{ managers: Manager[] }>('/api/admin/org-managers'),
]);

export function Admin() {
  const { t, i18n } = useTranslation();
  const [users, setUsers] = useState<AdminUser[]>([]);
  const [managers, setManagers] = useState<Manager[]>([]);
  const [error, setError] = useState(false);
  const [form, setForm] = useState({ orgKind: 'corp', orgId: '', characterId: '' });

  const apply = ([u, m]: Awaited<ReturnType<typeof fetchAll>>) => {
    setUsers(u.users);
    setManagers(m.managers);
  };
  useEffect(() => {
    let live = true;
    fetchAll().then(([u, m]) => { if (live) { setUsers(u.users); setManagers(m.managers); } }).catch(() => { if (live) setError(true); });
    return () => { live = false; };
  }, []);
  const load = () => fetchAll().then(apply);

  const save = (p: Promise<unknown>) => {
    setError(false);
    p.then(load).catch(() => setError(true));
  };
  const patchUser = (id: number, body: Partial<Pick<AdminUser, 'siteAdmin' | 'blocked'>>) =>
    save(api(`/api/admin/users/${id}`, { method: 'PATCH', body: JSON.stringify(body) }));
  const addManager = (e: React.FormEvent) => {
    e.preventDefault();
    save(api('/api/admin/org-managers', {
      method: 'POST',
      body: JSON.stringify({ orgKind: form.orgKind, orgId: Number(form.orgId), characterId: Number(form.characterId) }),
    }).then(() => setForm((f) => ({ ...f, orgId: '', characterId: '' }))));
  };
  const removeManager = (m: Manager) =>
    save(api(`/api/admin/org-managers/${m.orgKind}/${m.orgId}/${m.characterId}`, { method: 'DELETE' }));

  return (
    <main className="page">
      <h2>{t('admin.title')}</h2>
      {error && <p className="error">{t('admin.saveFailed')}</p>}

      <h3>{t('admin.sde')}</h3>
      <SdePanel />

      <h3>{t('admin.managers')}</h3>
      <p className="muted small">{t('admin.managersHint')}</p>
      <form className="row" onSubmit={addManager}>
        <select className="select" aria-label={t('admin.orgKind')} value={form.orgKind}
          onChange={(e) => setForm({ ...form, orgKind: e.target.value })}>
          <option value="corp">{t('admin.kindCorp')}</option>
          <option value="alliance">{t('admin.kindAlliance')}</option>
        </select>
        <input className="input" inputMode="numeric" placeholder={t('admin.orgId')} value={form.orgId}
          onChange={(e) => setForm({ ...form, orgId: e.target.value.replace(/\D/g, '') })} />
        <input className="input" inputMode="numeric" placeholder={t('admin.characterId')} value={form.characterId}
          onChange={(e) => setForm({ ...form, characterId: e.target.value.replace(/\D/g, '') })} />
        <button className="btn" disabled={!form.orgId || !form.characterId}>{t('admin.add')}</button>
      </form>
      {managers.length === 0 ? <p className="muted">{t('admin.none')}</p> : (
        <table className="table">
          <thead><tr><th>{t('admin.orgKind')}</th><th>{t('admin.orgId')}</th><th>{t('admin.character')}</th><th /></tr></thead>
          <tbody>
            {managers.map((m) => (
              <tr key={`${m.orgKind}:${m.orgId}:${m.characterId}`}>
                <td>{m.orgKind === 'corp' ? t('admin.kindCorp') : t('admin.kindAlliance')}</td>
                <td>{m.orgId}</td>
                <td>{m.characterName ?? m.characterId}</td>
                <td><button className="btn" onClick={() => removeManager(m)}>{t('admin.remove')}</button></td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      <h3>{t('admin.users')}</h3>
      <table className="table">
        <thead>
          <tr>
            <th>{t('admin.character')}</th><th>{t('admin.corp')}</th><th>{t('admin.alliance')}</th>
            <th>{t('admin.lastLogin')}</th><th>{t('admin.siteAdmin')}</th><th>{t('admin.blocked')}</th>
          </tr>
        </thead>
        <tbody>
          {users.map((u) => (
            <tr key={u.id}>
              <td>{u.characterName}</td>
              <td>{u.corpId ?? ''}</td>
              <td>{u.allianceId ?? ''}</td>
              <td>{u.lastLoginAt ? new Date(u.lastLoginAt).toLocaleString(i18n.resolvedLanguage) : ''}</td>
              <td><input type="checkbox" aria-label={t('admin.siteAdmin')} checked={u.siteAdmin}
                onChange={(e) => patchUser(u.id, { siteAdmin: e.target.checked })} /></td>
              <td><input type="checkbox" aria-label={t('admin.blocked')} checked={u.blocked}
                onChange={(e) => patchUser(u.id, { blocked: e.target.checked })} /></td>
            </tr>
          ))}
        </tbody>
      </table>
    </main>
  );
}
