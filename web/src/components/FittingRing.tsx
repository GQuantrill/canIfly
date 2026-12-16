import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { FitLayout, ItemGap, ModuleState } from '../api/types';
import { defaultState, ringSlots } from '../lib/fitting';
import { formatClock, levelLabel, shipRender, typeIcon } from '../lib/format';

/**
 * The fit as a ring of slots around the ship, like the in-game fitting
 * window. Modules the pilot can't use yet (from `missing`) are marked red;
 * hovering or focusing a slot shows what it is and what's missing. With
 * onCycle, clicking a module (or Enter/Space) steps its state for the stats.
 */
export function FittingRing({ shipTypeId, shipName, layout, missing, states, onCycle, heat }: {
  shipTypeId: number;
  shipName: string;
  layout: FitLayout;
  missing?: Record<number, ItemGap[]>;
  states?: Record<string, ModuleState>;
  onCycle?: (key: string) => void;
  /** Overheated modules: worst-case seconds to burn out, by key. */
  heat?: Record<string, number>;
}) {
  const { t } = useTranslation();
  const { slots, spacing } = ringSlots(layout);
  const size = Math.min(10, spacing * 0.85); // % of the ring box
  const [open, setOpen] = useState<number | null>(null);
  const tip = open !== null ? slots[open] : null;
  const tipGaps = tip?.module ? missing?.[tip.module.typeId] ?? [] : [];
  return (
    <figure className="fitting-ring" aria-label={shipName} onMouseLeave={() => setOpen(null)}>
      <div className="fitting-ring-track" />
      <img className="fitting-ring-ship" alt="" src={shipRender(shipTypeId, 512)} />
      <ul className="fitting-ring-slots">
        {slots.map((s, i) => {
          const blocked = !!(s.module && missing?.[s.module.typeId]?.length);
          const state = s.module ? states?.[s.module.key] ?? defaultState(s.module) : null;
          const label = s.module
            ? `${s.module.name}, ${t(`fit.state.${state}`)}${blocked ? ` (${t('fit.cannotUse')})` : ''}`
            : t(`fit.emptySlot.${s.kind}`);
          const cycle = s.module && onCycle ? () => onCycle(s.module!.key) : undefined;
          return (
            <li key={i} tabIndex={0} aria-label={label} role={cycle ? 'button' : undefined}
              onClick={cycle}
              onKeyDown={cycle && ((e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); cycle(); } })}
              className={`fitting-slot fitting-slot-${s.kind}${s.module ? '' : ' fitting-slot-empty'}${blocked ? ' fitting-slot-blocked' : ''}${open === i ? ' fitting-slot-open' : ''}${state ? ` fitting-slot-${state}` : ''}${cycle ? ' fitting-slot-click' : ''}`}
              style={{ left: `${s.x}%`, top: `${s.y}%`, width: `${size}%`, height: `${size}%` }}
              onMouseEnter={() => setOpen(i)} onFocus={() => setOpen(i)} onBlur={() => setOpen((o) => (o === i ? null : o))}>
              {s.module && <img alt="" src={typeIcon(s.module.typeId, 64)} />}
            </li>
          );
        })}
      </ul>
      {tip && (
        <div className={`fitting-tip${tip.y > 50 ? ' fitting-tip-above' : ''}${tip.x > 50 ? ' fitting-tip-left' : ''}`}
          style={{ left: `${tip.x}%`, top: `${tip.y}%` }} role="tooltip">
          <div className="fitting-tip-head">
            {tip.module && <img alt="" src={typeIcon(tip.module.typeId, 32)} />}
            <div>
              <strong>{tip.module ? tip.module.name : t(`fit.emptySlot.${tip.kind}`)}</strong>
              <div className="muted small">
                {t(`fit.slotName.${tip.kind}`)}
                {tip.module && <> &middot; {t(`fit.state.${states?.[tip.module.key] ?? defaultState(tip.module)}`)}</>}
              </div>
            </div>
          </div>
          {tip.module && heat?.[tip.module.key] !== undefined && (
            <div className="stat-bad small fitting-tip-hint">{t('fit.burnsOut', { time: formatClock(t, heat[tip.module.key]) })}</div>
          )}
          {tip.module && onCycle && <div className="muted small fitting-tip-hint">{t('fit.clickToCycle')}</div>}
          {tipGaps.length > 0 && (
            <div className="fitting-tip-gaps">
              <div className="stat-bad small">{t('fit.cannotUse')}</div>
              <ul>
                {tipGaps.map((g) => (
                  <li key={g.skillId} className="small">
                    {g.name} {levelLabel(g.level)} <span className="muted">({t('fit.youHave', { level: levelLabel(g.have) })})</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}
    </figure>
  );
}
