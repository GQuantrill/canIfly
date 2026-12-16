import { useTranslation } from 'react-i18next';

/** A table row that names a skill group and folds it open or shut. */
export function SkillGroupHeader({ group, count, trained, open, columns, onToggle }: {
  group: string; count: number;
  /** How many of the group's skills the pilot has trained; omitted = just the count. */
  trained?: number;
  open: boolean; columns: number; onToggle: () => void;
}) {
  const { t } = useTranslation();
  return (
    <tr className="skill-group">
      <th colSpan={columns}>
        <button type="button" className="skill-group-toggle" aria-expanded={open} onClick={onToggle}>
          <span aria-hidden="true">{open ? '\u25be' : '\u25b8'}</span> {group || t('fit.otherSkills')}
          {trained === undefined
            ? <span className="muted small"> ({count})</span>
            : <span className={`small ${trained >= count ? 'group-done' : 'muted'}`}> ({t('fit.trainedOf', { trained, total: count })})</span>}
        </button>
      </th>
    </tr>
  );
}
