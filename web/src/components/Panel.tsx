import { FoldButton } from './FoldButton';
import { usePanel } from '../lib/panels';

/** A foldable page section; `summary` stays visible when it's folded. */
export function Panel({ id, title, summary, defaultOpen = true, openNow = false, children }: {
  id: string;
  title: string;
  summary?: React.ReactNode;
  defaultOpen?: boolean;
  /** Open on this visit even if folded before (it holds a result to show). */
  openNow?: boolean;
  children: React.ReactNode;
}) {
  const [open, toggle] = usePanel(id, defaultOpen, openNow);
  return (
    <section className={`panel${open ? '' : ' panel-closed'}`}>
      <h3 className="panel-head">
        <FoldButton open={open} onToggle={toggle}>{title}</FoldButton>
        {summary && <span className="panel-summary">{summary}</span>}
      </h3>
      {open && <div className="panel-body">{children}</div>}
    </section>
  );
}
