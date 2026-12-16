import { useTranslation } from 'react-i18next';
import type { FitBadge } from '../api/types';
import { formatDuration } from '../lib/format';

/** Can fly / minimum only / can't fly, with the training time that's left. */
export function StatusBadge({ badge, detail = true }: { badge: FitBadge | undefined; detail?: boolean }) {
  const { t } = useTranslation();
  if (!badge) return <span className="badge badge-unknown">{t('status.unknown')}</span>;
  const time = badge.status === 'missing' ? badge.minTrainSeconds
    : badge.status === 'min_only' ? badge.recommendedTrainSeconds : 0;
  return (
    <>
      <span className={`badge badge-${badge.status}`}>
        {t(`status.${badge.status}`)}
        {detail && time > 0 && <span className="badge-time"> · {formatDuration(t, time)}</span>}
      </span>
      {badge.clone === 'alpha' && badge.minNeedsOmega && <span className="badge badge-omega">{t('status.needsOmega')}</span>}
    </>
  );
}
