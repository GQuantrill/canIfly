import type { DoctrineSummary, FitSummary } from '../api/types';

/** The words of a search, lower-case; at most 10 (a pasted paragraph isn't a search). */
export function searchWords(query: string): string[] {
  return query.toLowerCase().split(/\s+/).filter(Boolean).slice(0, 10);
}

/**
 * The doctrines a search finds, each with the fits to show. Every word must
 * appear in the doctrine's name or group, or in a fit's name, role, ship or
 * ship class. A doctrine found by its own name or group keeps all its fits;
 * otherwise only the fits that match. No words = everything.
 */
export function searchDoctrines(doctrines: DoctrineSummary[], words: string[]): { doctrine: DoctrineSummary; fits: FitSummary[] }[] {
  if (words.length === 0) return doctrines.map((d) => ({ doctrine: d, fits: d.fits }));
  const out: { doctrine: DoctrineSummary; fits: FitSummary[] }[] = [];
  for (const d of doctrines) {
    const own = `${d.name} ${d.category ?? ''}`.toLowerCase();
    if (words.every((w) => own.includes(w))) { out.push({ doctrine: d, fits: d.fits }); continue; }
    const fits = d.fits.filter((f) => {
      const text = `${own} ${f.name} ${f.role ?? ''} ${f.shipName} ${f.shipGroup ?? ''}`.toLowerCase();
      return words.every((w) => text.includes(w));
    });
    if (fits.length > 0) out.push({ doctrine: d, fits });
  }
  return out;
}
