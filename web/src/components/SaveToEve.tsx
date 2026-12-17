import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '../api/client';
import { useAuth } from '../context/AuthContext';
import { errorCode } from '../lib/useApi';
import { FITTINGS_SCOPE, grantFittingsUrl } from '../lib/fittings';
import { ApiMessage } from './ApiMessage';

/**
 * "Save to EVE": the fit into the active character's in-game fittings. A
 * character that hasn't given canIfly the fittings permission goes to EVE to
 * grant it first, and comes back to this page. Hidden unless the install
 * allows it.
 */
export function SaveToEve({ fitId, hasOptional, granted, grantFailed = false }: {
  fitId: number; hasOptional: boolean;
  /** Back from EVE: the permission was given, or EVE sent no code (declined, or not allowed by this install's EVE application). */
  granted: boolean; grantFailed?: boolean;
}) {
  const { t } = useTranslation();
  const { user } = useAuth();
  const [optional, setOptional] = useState(false);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [needsGrant, setNeedsGrant] = useState(false);
  if (!user?.canSaveFittings) return null;
  const allowed = !needsGrant && (user.scopes?.includes(FITTINGS_SCOPE) ?? false);

  const save = () => {
    setBusy(true); setError(null); setDone(null);
    api<{ name: string; characterName: string }>(`/api/doctrines/fits/${fitId}/save-to-eve`, { method: 'POST', body: JSON.stringify({ optional }) })
      .then((r) => setDone(t('fit.saveToEve.done', { name: r.name, character: r.characterName })))
      .catch((err) => { const code = errorCode(err); if (code === 'scope_missing') setNeedsGrant(true); else setError(code); })
      .finally(() => setBusy(false));
  };
  return (
    <span className="save-to-eve">
      {allowed
        ? <button className="btn" disabled={busy} onClick={save}>{t('fit.saveToEve.button')}</button>
        : <a className="btn" href={grantFittingsUrl(fitId)} title={t('fit.saveToEve.grantHint')}>{t('fit.saveToEve.button')}</a>}
      {allowed && hasOptional && (
        <label className="small"><input type="checkbox" checked={optional} onChange={(e) => setOptional(e.target.checked)} /> {t('fit.saveToEve.withOptional')}</label>
      )}
      {granted && allowed && !done && !error && <span className="muted small">{t('fit.saveToEve.granted')}</span>}
      {grantFailed && !allowed && <span className="error small">{t('fit.saveToEve.grantFailed')}</span>}
      {done && <span className="small group-done" role="status">{done}</span>}
      <ApiMessage code={error} />
    </span>
  );
}
