import { useId } from 'react';
import { useTranslation } from 'react-i18next';

/**
 * Free text for a fit role or a doctrine group, suggesting the labels the
 * org already uses so names stay consistent. Empty = none.
 */
export function LabelInput({ kind, value, onChange, suggestions }: {
  kind: 'role' | 'group';
  value: string;
  onChange: (v: string) => void;
  suggestions: string[];
}) {
  const { t } = useTranslation();
  const listId = useId();
  const label = kind === 'role' ? t('fit.role') : t('doctrine.group');
  const hint = kind === 'role' ? t('fit.roleOptional') : t('doctrine.groupOptional');
  return (
    <>
      <input className="input" maxLength={50} list={listId} placeholder={hint} aria-label={label}
        value={value} onChange={(e) => onChange(e.target.value)} />
      <datalist id={listId}>{suggestions.map((r) => <option key={r} value={r} />)}</datalist>
    </>
  );
}
