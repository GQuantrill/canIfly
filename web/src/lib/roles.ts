/**
 * Fits by role, keeping the server's order (roles A-Z, no role last).
 * One group with role null when no fit has a role, so lists without roles
 * look as before.
 */
export function groupByRole<T extends { role: string | null }>(fits: T[]): [string | null, T[]][] {
  const out: [string | null, T[]][] = [];
  for (const f of fits) {
    const last = out[out.length - 1];
    if (last && last[0] === f.role) last[1].push(f);
    else out.push([f.role, [f]]);
  }
  return out;
}
