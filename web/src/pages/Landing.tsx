import { useTranslation } from 'react-i18next';
import { LanguagePicker } from '../components/Header';
import { ssoErrorKey } from '../lib/sso';
import { signInUrl } from '../lib/fittings';


export function Landing() {
  const { t } = useTranslation();
  const err = new URLSearchParams(window.location.search).get('error');
  return (
    <main className="landing">
      <h1>canIfly</h1>
      <p className="muted">{t('app.tagline')}</p>
      {err && <p className="error">{t(ssoErrorKey(err))}</p>}
      <a className="btn btn-primary" href={signInUrl('/auth/login')}>{t('landing.login')}</a>
      <p className="muted small">{t('landing.why')}</p>
      <LanguagePicker />
    </main>
  );
}
