import { useTranslation } from 'react-i18next';
import type { HistoryEntry, LevelChange } from '../api/types';
import { useApi } from '../lib/useApi';
import { levelLabel } from '../lib/format';
import { ApiMessage } from './ApiMessage';

const lvl = (v: { min: number; recommended: number | null } | null) =>
  v === null ? '-' : `${v.min > 0 ? levelLabel(v.min) : '-'}${v.recommended ? ` / ${levelLabel(v.recommended)}` : ''}`;

function Changes({ changes, names }: { changes: LevelChange[]; names: Record<string, string> }) {
  return (
    <ul className="small">
      {changes.map((c) => (
        <li key={c.skillId}>{names[c.skillId] ?? `#${c.skillId}`}: {lvl(c.before)} → {lvl(c.after)}</li>
      ))}
    </ul>
  );
}

/** A doctrine's change history (managers only). */
export function History({ doctrineId }: { doctrineId: number }) {
  const { t, i18n } = useTranslation();
  const h = useApi<{ entries: HistoryEntry[]; skillNames: Record<string, string> }>(`/api/doctrines/${doctrineId}/history`);
  if (h.error) return <ApiMessage code={h.error} />;
  if (!h.data) return <p className="muted">{t('app.loading')}</p>;
  if (h.data.entries.length === 0) return <p className="muted">{t('history.empty')}</p>;
  return (
    <>
      <p className="muted small">{t('history.levelsKey')}</p>
      <ul className="history">
        {h.data.entries.map((e) => (
          <li key={e.id}>
            <span className="muted small">{new Date(e.at).toLocaleString(i18n.resolvedLanguage)}</span>{' '}
            <strong>{e.characterName ?? t('history.system')}</strong>{' '}
            {t(`history.${e.action.replace('.', '_')}`, {
              name: e.detail.name ?? '', before: e.detail.nameBefore ?? '', fit: e.detail.fit ?? '', ship: e.detail.ship ?? '',
            })}
            {e.detail.nameBefore && <span className="muted small"> ({t('history.renamed', { before: e.detail.nameBefore })})</span>}
            {e.detail.role !== undefined && e.detail.roleBefore !== undefined && (
              <span className="muted small"> ({t('history.roleChanged', { before: e.detail.roleBefore ?? t('fit.noRole'), after: e.detail.role ?? t('fit.noRole') })})</span>
            )}
            {e.detail.category !== undefined && e.detail.categoryBefore !== undefined && (
              <span className="muted small"> ({t('history.groupChanged', { before: e.detail.categoryBefore ?? t('doctrine.noGroup'), after: e.detail.category ?? t('doctrine.noGroup') })})</span>
            )}
            {e.detail.eftReplaced && <span className="muted small"> ({t('history.eftReplaced')})</span>}
            {e.detail.optionalChanged && <span className="muted small"> ({t('history.optionalChanged')})</span>}
            {e.detail.changes && e.detail.changes.length > 0 && <Changes changes={e.detail.changes} names={h.data!.skillNames} />}
          </li>
        ))}
      </ul>
    </>
  );
}
