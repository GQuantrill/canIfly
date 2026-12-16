import { useTranslation } from 'react-i18next';
import { apiUrl } from '../api/client';
import { LanguagePicker } from '../components/Header';

const KNOWN_ERRORS = new Set(['not_permitted', 'blocked', 'esi_unavailable', 'sso_failed']);

export function Landing() {
  const { t } = useTranslation();
  const err = new URLSearchParams(window.location.search).get('error');
  return (
    <main className="landing">
      <h1>canIfly</h1>
      <p className="muted">{t('app.tagline')}</p>
      {err && <p className="error">{t(`errors.${KNOWN_ERRORS.has(err) ? err : 'sso_failed'}`)}</p>}
      <a className="btn btn-primary" href={apiUrl('/auth/login')}>{t('landing.login')}</a>
      <p className="muted small">{t('landing.why')}</p>
      <LanguagePicker />
    </main>
  );
}
