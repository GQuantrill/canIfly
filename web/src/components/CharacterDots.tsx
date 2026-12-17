import { useTranslation } from 'react-i18next';
import type { CharacterBadge } from '../api/types';
import { portrait } from '../lib/characters';
import { badgeTime, formatDuration } from '../lib/format';

/**
 * A small portrait per character, ringed by whether they can fly the fit
 * (green can fly, amber minimum only, red can't, grey unknown). With onPick,
 * the other characters are buttons that make that one active. The name shows
 * at once on hover or focus (a title tooltip takes a second to appear).
 */
export function CharacterDots({ characters, onPick }: { characters: CharacterBadge[]; onPick?: (characterId: number) => void }) {
  const { t } = useTranslation();
  return (
    <span className="char-dots">
      {characters.map((c) => {
        const state = c.badge?.status ?? 'unknown';
        // Name, status and the training it waits on: the list shows no badge when
        // there are several characters, so the time is here.
        const time = c.badge ? badgeTime(c.badge) : 0;
        const status = c.badge ? `${t(`status.${c.badge.status}`)}${time > 0 ? ` · ${formatDuration(t, time)}` : ''}` : t('characters.unchecked');
        const label = `${c.name}${c.active ? ` (${t('characters.active')})` : ''}: ${status}`;
        const img = <img alt="" src={portrait(c.characterId, 64)} />;
        const cls = `char-dot char-${state}${c.active ? ' char-active' : ''}`;
        return onPick && !c.active
          ? <button key={c.characterId} type="button" className={cls} data-tip={label} aria-label={label} onClick={() => onPick(c.characterId)}>{img}</button>
          : <span key={c.characterId} className={cls} data-tip={label} role="img" tabIndex={0} aria-label={label}>{img}</span>;
      })}
    </span>
  );
}
