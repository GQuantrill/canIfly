import { useState } from 'react';

const STORE_KEY = 'canifly.panels';

function read(): Record<string, boolean> {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(STORE_KEY) ?? '{}');
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
    return Object.fromEntries(Object.entries(raw).filter(([, v]) => typeof v === 'boolean')) as Record<string, boolean>;
  } catch {
    return {};
  }
}

/** Whether a page panel is open: the reader's last choice in this browser, else the default. */
export function usePanel(id: string, defaultOpen: boolean): [boolean, () => void] {
  const [open, setOpen] = useState(() => read()[id] ?? defaultOpen);
  const toggle = () => setOpen((o) => {
    try {
      localStorage.setItem(STORE_KEY, JSON.stringify({ ...read(), [id]: !o }));
    } catch {
      // Storage full or blocked: the panel still folds for this page.
    }
    return !o;
  });
  return [open, toggle];
}
