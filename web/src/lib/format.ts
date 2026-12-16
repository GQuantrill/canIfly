import type { FitBadge } from '../api/types';
import type { TFunction } from 'i18next';

/** Training time as "2d 4h 13m" in the reader's language. */
export function formatDuration(t: TFunction, seconds: number): string {
  if (seconds <= 0) return t('time.none');
  if (seconds < 60) return t('time.underMinute');
  const total = Math.ceil(seconds / 60);
  const d = Math.floor(total / 1440);
  const h = Math.floor((total % 1440) / 60);
  const m = total % 60;
  const parts: string[] = [];
  if (d) parts.push(t('time.d', { n: d }));
  if (h) parts.push(t('time.h', { n: h }));
  if (m && d === 0) parts.push(t('time.m', { n: m }));
  return parts.join(' ');
}

/** A short span as "1m 30s" (capacitor time and the like). */
export function formatClock(t: TFunction, seconds: number): string {
  const total = Math.max(0, Math.round(seconds));
  const m = Math.floor(total / 60);
  const s = total % 60;
  if (m === 0) return t('time.s', { n: s });
  if (m >= 60) return [t('time.h', { n: Math.floor(m / 60) }), t('time.m', { n: m % 60 })].join(' ');
  return s ? `${t('time.m', { n: m })} ${t('time.s', { n: s })}` : t('time.m', { n: m });
}

/** Roman numerals are how EVE writes skill levels. */
export const ROMAN = ['0', 'I', 'II', 'III', 'IV', 'V'] as const;
export const levelLabel = (n: number) => ROMAN[Math.max(0, Math.min(5, n))];

export const shipRender = (typeId: number, size: 64 | 128 | 256 | 512 = 128) =>
  `https://images.evetech.net/types/${typeId}/render?size=${size}`;
export const typeIcon = (typeId: number, size: 32 | 64 = 32) =>
  `https://images.evetech.net/types/${typeId}/icon?size=${size}`;

/** An org's name, or "Corporation 98000001" while the name is unknown. */
export function orgLabel(t: TFunction, o: { kind: string; id: number; name?: string | null }): string {
  return o.name ?? `${t(o.kind === 'corp' ? 'doctrines.corp' : 'doctrines.alliance')} ${o.id}`;
}

/** The training time a badge's status is waiting on: to the minimum, or (minimum only) to the recommended levels. */
export const badgeTime = (badge: FitBadge): number => badge.status === 'missing' ? badge.minTrainSeconds
  : badge.status === 'min_only' ? badge.recommendedTrainSeconds : 0;
