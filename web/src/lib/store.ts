/** A JSON object kept in localStorage; anything missing or unreadable counts as empty. */
export function readJsonStore(key: string): Record<string, unknown> {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(key) ?? '{}');
    return raw && typeof raw === 'object' && !Array.isArray(raw) ? raw as Record<string, unknown> : {};
  } catch {
    return {};
  }
}

/** Saves it; a full or blocked storage just means the choice isn't remembered. */
export function writeJsonStore(key: string, value: Record<string, unknown>): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Nothing to do: the page still works for this visit.
  }
}
