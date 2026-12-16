/** The button that folds a section, group or table rows open or shut, with its caret. */
export function FoldButton({ open, onToggle, className = 'fold-toggle', children }: {
  open: boolean;
  onToggle: () => void;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <button type="button" className={className} aria-expanded={open} onClick={onToggle}>
      <span aria-hidden="true">{open ? '\u25be' : '\u25b8'}</span> {children}
    </button>
  );
}
