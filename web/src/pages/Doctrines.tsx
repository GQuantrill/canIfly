import { useTranslation } from 'react-i18next';
import { useAuth } from '../context/AuthContext';

// Placeholder: the doctrine list and fit pages are the next piece of work
// (see CLAUDE.md, "What to build").
export function Doctrines() {
  const { t } = useTranslation();
  const { user } = useAuth();
  return (
    <main className="page">
      <h2>{t('doctrines.title')}</h2>
      {user && user.managedOrgs.length > 0 && <p className="muted">{t('doctrines.manager')}</p>}
      <p className="muted">{t('doctrines.empty')}</p>
    </main>
  );
}
