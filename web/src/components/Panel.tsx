import { usePanel } from '../lib/panels';

/** A foldable page section; `summary` stays visible when it's folded. */
export function Panel({ id, title, summary, defaultOpen = true, children }: {
  id: string;
  title: string;
  summary?: React.ReactNode;
  defaultOpen?: boolean;
  children: React.ReactNode;
}) {
  const [open, toggle] = usePanel(id, defaultOpen);
  return (
    <section className={`panel${open ? '' : ' panel-closed'}`}>
      <h3 className="panel-head">
        <button type="button" className="fold-toggle" aria-expanded={open} onClick={toggle}>
          <span aria-hidden="true">{open ? '▾' : '▸'}</span> {title}
        </button>
        {summary && <span className="panel-summary">{summary}</span>}
      </h3>
      {open && <div className="panel-body">{children}</div>}
    </section>
  );
}
