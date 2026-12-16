/**
 * Items in runs of the same label, keeping the server's order (labels A-Z,
 * none last). Used for fit roles and doctrine groups.
 */
export function groupRuns<T>(items: T[], label: (item: T) => string | null): [string | null, T[]][] {
  const out: [string | null, T[]][] = [];
  for (const it of items) {
    const key = label(it) ?? null;
    const last = out[out.length - 1];
    if (last && last[0] === key) last[1].push(it);
    else out.push([key, [it]]);
  }
  return out;
}

/** Fits by role. */
export const groupByRole = <T extends { role: string | null }>(fits: T[]) => groupRuns(fits, (f) => f.role);

/** True when any run has a label, i.e. headings are worth showing. */
export const hasLabels = (runs: [string | null, unknown[]][]) => runs.some(([k]) => typeof k === 'string');
