import { FoldButton } from './FoldButton';

/** A heading that folds the list under it open or shut (fit roles, doctrine groups). */
export function FoldHeading({ label, count, open, className, onToggle }: {
  label: string; count: number; open: boolean; className: string; onToggle: () => void;
}) {
  return (
    <h4 className={className}>
      <FoldButton open={open} onToggle={onToggle}>
        {label}<span className="muted small"> ({count})</span>
      </FoldButton>
    </h4>
  );
}
