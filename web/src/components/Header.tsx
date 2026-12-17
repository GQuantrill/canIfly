import { useState } from 'react';
import { NavLink } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useAuth, type AuthUser } from '../context/AuthContext';
import { api } from '../api/client';
import { portrait, switchCharacter } from '../lib/characters';
import { ConfirmButton } from './ConfirmButton';
import { ApiMessage } from './ApiMessage';
import { errorCode } from '../lib/useApi';
import { ssoErrorKey } from '../lib/sso';
import { signInUrl } from '../lib/fittings';
import { ensureLanguage, LANGUAGE_NAMES, SUPPORTED_LANGUAGES } from '../i18n';

export function LanguagePicker() {
  const { t, i18n } = useTranslation();
  return (
    <select
      className="select"
      aria-label={t('app.language')}
      value={i18n.resolvedLanguage ?? 'en'}
      onChange={(e) => { const l = e.target.value; void ensureLanguage(l).then(() => i18n.changeLanguage(l)); }}
    >
      {SUPPORTED_LANGUAGES.map((l) => <option key={l} value={l}>{LANGUAGE_NAMES[l]}</option>)}
    </select>
  );
}

export function Header() {
  const { t } = useTranslation();
  const { user, logout } = useAuth();
  if (!user) return null;
  return (
    <header className="header">
      <span className="brand">canIfly</span>
      <nav className="nav">
        <NavLink to="/">{t('nav.doctrines')}</NavLink>
        {user.siteAdmin && <NavLink to="/admin">{t('nav.admin')}</NavLink>}
      </nav>
      <span className="spacer" />
      <LanguagePicker />
      <CharacterMenu user={user} />
      <button className="btn" onClick={() => void logout()}>{t('nav.logout')}</button>
    </header>
  );
}

/** The active character; opens to switch to, add or remove the account's other characters. */
function CharacterMenu({ user }: { user: AuthUser }) {
  const { t } = useTranslation();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = (p: Promise<unknown>) => { setBusy(true); setError(null); p.catch((err) => { setBusy(false); setError(errorCode(err)); }); };
  const remove = (characterId: number) =>
    run(api('/auth/remove-character', { method: 'POST', body: JSON.stringify({ characterId }) }).then(() => window.location.reload()));
  return (
    <details className="char-menu">
      <summary>
        <img className="portrait" alt="" src={portrait(user.characterId)} />
        <span>{user.characterName}</span>
      </summary>
      <div className="char-menu-body" aria-label={t('characters.title')}>
        <ul>
          {user.characters.map((c) => (
            <li key={c.characterId}>
              <img className="portrait" alt="" src={portrait(c.characterId)} />
              <span className="char-name">{c.name}</span>
              {c.active ? <span className="muted small">{t('characters.active')}</span> : (
                <>
                  {c.linked
                    ? <button className="btn" disabled={busy} onClick={() => run(switchCharacter(c.characterId))}>{t('characters.switch')}</button>
                    : <a className="btn" href={signInUrl('/auth/add-character')} title={t('characters.unlinkedHint')}>{t('characters.signInAgain')}</a>}
                  <ConfirmButton label={t('characters.remove')} confirmLabel={t('characters.confirmRemove')} onConfirm={() => remove(c.characterId)} />
                </>
              )}
            </li>
          ))}
        </ul>
        <ApiMessage code={error} />
        <a className="btn" href={signInUrl('/auth/add-character')}>{t('characters.add')}</a>
        <p className="muted small">{t('characters.hint')}</p>
      </div>
    </details>
  );
}

/** After adding a character, SSO returns with ?added=1 or ?add_error=code: say how it went once. */
export function AddCharacterNotice() {
  const { t } = useTranslation();
  const [note] = useState(() => {
    const p = new URLSearchParams(window.location.search);
    const err = p.get('add_error');
    if (p.has('added') || err) window.history.replaceState(null, '', window.location.pathname);
    if (err) return { error: true, text: t('characters.addFailed', { reason: t(ssoErrorKey(err)) }) };
    return p.has('added') ? { error: false, text: t('characters.added') } : null;
  });
  const [open, setOpen] = useState(true);
  if (!note || !open) return null;
  return (
    <div className={`page notice ${note.error ? 'error' : 'notice-ok'}`} role="status">
      {note.text} <button className="btn" onClick={() => setOpen(false)}>{t('common.close')}</button>
    </div>
  );
}
