import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '../api/client';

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
