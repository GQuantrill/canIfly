import { NavLink } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useAuth } from '../context/AuthContext';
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
      <img className="portrait" alt="" src={`https://images.evetech.net/characters/${user.characterId}/portrait?size=64`} />
      <span>{user.characterName}</span>
      <button className="btn" onClick={() => void logout()}>{t('nav.logout')}</button>
    </header>
  );
}
