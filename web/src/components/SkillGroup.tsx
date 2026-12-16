import { useTranslation } from 'react-i18next';

/** A table row that names a skill group and folds it open or shut. */
export function SkillGroupHeader({ group, count, open, columns, onToggle }: {
  group: string; count: number; open: boolean; columns: number; onToggle: () => void;
}) {
  const { t } = useTranslation();
  return (
    <tr className="skill-group">
      <th colSpan={columns}>
        <button type="button" className="skill-group-toggle" aria-expanded={open} onClick={onToggle}>
          <span aria-hidden="true">{open ? '\u25be' : '\u25b8'}</span> {group || t('fit.otherSkills')}
          <span className="muted small"> ({count})</span>
        </button>
      </th>
    </tr>
  );
}
