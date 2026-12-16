import { useTranslation } from 'react-i18next';
import type { FitLayout } from '../api/types';
import { ringSlots } from '../lib/fitting';
import { shipRender, typeIcon } from '../lib/format';

/** The fit as a ring of slots around the ship, like the in-game fitting window. */
export function FittingRing({ shipTypeId, shipName, layout }: { shipTypeId: number; shipName: string; layout: FitLayout }) {
  const { t } = useTranslation();
  const { slots, spacing } = ringSlots(layout);
  const size = Math.min(10, spacing * 0.85); // % of the ring box
  return (
    <figure className="fitting-ring" aria-label={shipName}>
      <div className="fitting-ring-track" />
      <img className="fitting-ring-ship" alt="" src={shipRender(shipTypeId, 512)} />
      <ul className="fitting-ring-slots">
        {slots.map((s, i) => (
          <li key={i} className={`fitting-slot fitting-slot-${s.kind}${s.module ? '' : ' fitting-slot-empty'}`}
            style={{ left: `${s.x}%`, top: `${s.y}%`, width: `${size}%`, height: `${size}%` }}
            title={s.module?.name ?? t(`fit.emptySlot.${s.kind}`)}>
            {s.module
              ? <img alt={s.module.name} src={typeIcon(s.module.typeId, 64)} />
              : <span className="sr-only">{t(`fit.emptySlot.${s.kind}`)}</span>}
          </li>
        ))}
      </ul>
    </figure>
  );
}
