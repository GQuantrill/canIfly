/** A heading that folds the list under it open or shut (fit roles, doctrine groups). */
export function FoldHeading({ label, count, open, className, onToggle }: {
  label: string; count: number; open: boolean; className: string; onToggle: () => void;
}) {
  return (
    <h4 className={className}>
      <button type="button" className="fold-toggle" aria-expanded={open} onClick={onToggle}>
        <span aria-hidden="true">{open ? '\u25be' : '\u25b8'}</span> {label}
        <span className="muted small"> ({count})</span>
      </button>
    </h4>
  );
}
