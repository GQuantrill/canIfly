import { useState } from 'react';
import { readJsonStore, writeJsonStore } from './store';

const STORE_KEY = 'canifly.panels';

const read = (): Record<string, boolean> =>
  Object.fromEntries(Object.entries(readJsonStore(STORE_KEY)).filter(([, v]) => typeof v === 'boolean')) as Record<string, boolean>;

/** Whether a page panel is open: the reader's last choice in this browser, else the default. */
export function usePanel(id: string, defaultOpen: boolean): [boolean, () => void] {
  const [open, setOpen] = useState(() => read()[id] ?? defaultOpen);
  const toggle = () => setOpen((o) => {
    writeJsonStore(STORE_KEY, { ...read(), [id]: !o });
    return !o;
  });
  return [open, toggle];
}
