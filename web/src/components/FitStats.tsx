import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { BoostChoice, BoostOptions, BurstFamily, FitStats as Stats, FitStatsResponse, StatBar, StatLayer, TargetRow } from '../api/types';
import { useApi } from '../lib/useApi';
import { formatClock } from '../lib/format';

/** The fitting window's numbers: fitting, capacitor, offense, defense, navigation, targeting, drones. */
export function FitStats({ data, skills, onSkills, boosts, onBoosts, statesChanged, onResetStates }: {
  data: FitStatsResponse | null;
  skills: 'pilot' | 'all5';
  onSkills: (s: 'pilot' | 'all5') => void;
  boosts?: BoostChoice;
  onBoosts?: (b: BoostChoice) => void;
  /** Some module states were changed in the ring; offers a reset. */
  statesChanged?: boolean;
  onResetStates?: () => void;
}) {
  const { t, i18n } = useTranslation();
  const nf = (n: number, digits = 0) => new Intl.NumberFormat(i18n.resolvedLanguage, { maximumFractionDigits: digits, minimumFractionDigits: digits }).format(n);
  const s: Stats | null | undefined = data?.stats;
  return (
    <section className="fit-stats" aria-label={t('stats.title')}>
      <div className="fit-stats-skills" role="group" aria-label={t('stats.skillsUsed')}>
        <button type="button" className={`btn btn-small${skills === 'pilot' ? ' btn-on' : ''}`} aria-pressed={skills === 'pilot'}
          disabled={data !== null && !data.pilotAvailable} onClick={() => onSkills('pilot')}>{t('stats.yourSkills')}</button>
        <button type="button" className={`btn btn-small${skills === 'all5' ? ' btn-on' : ''}`} aria-pressed={skills === 'all5'}
          onClick={() => onSkills('all5')}>{t('stats.allFive')}</button>
        {statesChanged && onResetStates && (
          <button type="button" className="btn btn-small" onClick={onResetStates}>{t('stats.resetStates')}</button>
        )}
      </div>
      {data && !data.pilotAvailable && <p className="muted small">{t('stats.pilotUnavailable')}</p>}
      {!data && <p className="muted small">{t('app.loading')}</p>}
      {data && !s && <p className="muted small">{t('stats.unavailable')}</p>}
      {s && (
        <div className="fit-stats-grid">
          <Block title={t('stats.fitting')}>
            <Meter label={t('stats.cpu')} bar={s.fitting.cpu} unit="tf" nf={nf} />
            <Meter label={t('stats.power')} bar={s.fitting.power} unit="MW" nf={nf} />
            <Meter label={t('stats.calibration')} bar={s.fitting.calibration} unit="" nf={nf} />
            <Row label={t('stats.turrets')} value={`${s.fitting.turrets.used} / ${s.fitting.turrets.total}`} bad={s.fitting.turrets.used > s.fitting.turrets.total} />
            <Row label={t('stats.launchers')} value={`${s.fitting.launchers.used} / ${s.fitting.launchers.total}`} bad={s.fitting.launchers.used > s.fitting.launchers.total} />
          </Block>
          <Block title={t('stats.capacitor')}>
            <Row label={t('stats.capacity')} value={`${nf(s.capacitor.capacity)} GJ · ${nf(s.capacitor.rechargeSeconds, 1)} s`} />
            <Row label={t('stats.capUse')} value={`${nf(s.capacitor.usePerSecond, 1)} GJ/s`} />
            <Row label={t('stats.capState')} bad={!s.capacitor.stable} good={s.capacitor.stable}
              value={s.capacitor.stable
                ? t('stats.stableAt', { pct: nf(s.capacitor.stablePercent ?? 100) })
                : t('stats.lastsFor', { time: formatClock(t, s.capacitor.lastsSeconds ?? 0) })} />
          </Block>
          <Block title={t('stats.offense')}>
            <Row label={t('stats.dps')} value={nf(s.offense.weaponDps + s.offense.droneDps + s.offense.fighterDps, 1)} strong />
            <Row label={t('stats.weapons')} value={`${nf(s.offense.weaponDps, 1)} · ${t('stats.volley')} ${nf(s.offense.weaponVolley)}`} />
            <Row label={t('stats.sustained')} value={nf(s.offense.weaponDpsSustained, 1)} />
            {s.offense.weaponDpsSpooled !== null && (
              <Row label={t('stats.spooled')} value={t('stats.spooledValue', { dps: nf(s.offense.weaponDpsSpooled, 1), time: nf(s.offense.spoolSeconds ?? 0, 0) })} />
            )}
            <Row label={t('stats.drones')} value={nf(s.offense.droneDps, 1)} />
            {s.fighters.tubes.total > 0 && (
              <Row label={t('stats.fighters')} value={`${nf(s.offense.fighterDps, 1)} · ${t('stats.withRearm')} ${nf(s.offense.fighterDpsSustained, 1)}`} />
            )}
          </Block>
          <Block title={t('stats.defense')}>
            <Row label={t('stats.ehp')} value={nf(s.defense.ehp)} strong />
            <table className="resist-table">
              <thead>
                <tr><th /><th>{t('stats.hp')}</th>
                  <th className="dmg-em" title={t('stats.em')}>{t('stats.emShort')}</th>
                  <th className="dmg-th" title={t('stats.thermal')}>{t('stats.thermalShort')}</th>
                  <th className="dmg-ki" title={t('stats.kinetic')}>{t('stats.kineticShort')}</th>
                  <th className="dmg-ex" title={t('stats.explosive')}>{t('stats.explosiveShort')}</th></tr>
              </thead>
              <tbody>
                <Layer label={t('stats.shield')} l={s.defense.shield} nf={nf} />
                <Layer label={t('stats.armor')} l={s.defense.armor} nf={nf} />
                <Layer label={t('stats.hull')} l={s.defense.hull} nf={nf} />
              </tbody>
            </table>
            <Row label={t('stats.shieldRecharge')} value={`${nf(s.defense.shieldRechargePerSecond, 1)} HP/s`} />
            {(s.defense.repairPerSecond.shield + s.defense.repairPerSecond.armor + s.defense.repairPerSecond.hull) > 0 && (
              <Row label={t('stats.repair')} value={`${nf(s.defense.repairPerSecond.shield + s.defense.repairPerSecond.armor + s.defense.repairPerSecond.hull, 1)} HP/s`} />
            )}
          </Block>
          <Block title={t('stats.navigation')}>
            <Row label={t('stats.speed')} value={`${nf(s.navigation.maxVelocity)} m/s`} />
            <Row label={t('stats.align')} value={`${nf(s.navigation.alignSeconds, 2)} s`} />
            <Row label={t('stats.warp')} value={`${nf(s.navigation.warpSpeed, 2)} AU/s`} />
            <Row label={t('stats.signature')} value={`${nf(s.navigation.signatureRadius)} m`} />
          </Block>
          <Block title={t('stats.targeting')}>
            <Row label={t('stats.range')} value={`${nf(s.targeting.maxRange / 1000, 1)} km`} />
            <Row label={t('stats.scanRes')} value={`${nf(s.targeting.scanResolution)} mm`} />
            <Row label={t('stats.maxTargets')} value={nf(s.targeting.maxTargets)} />
            <Row label={t('stats.sensor')} value={nf(s.targeting.sensorStrength, 1)} />
          </Block>
          {(s.drones.bandwidth.total > 0 || s.drones.bay.total > 0) && (
            <Block title={t('stats.drones')}>
              <Meter label={t('stats.bandwidth')} bar={s.drones.bandwidth} unit="Mbit/s" nf={nf} />
              <Meter label={t('stats.droneBay')} bar={s.drones.bay} unit="m³" nf={nf} />
              <Row label={t('stats.activeDrones')} value={nf(s.drones.active)} />
            </Block>
          )}
          {s.fighters.tubes.total > 0 && (
            <Block title={t('stats.fighters')}>
              <Meter label={t('stats.fighterTubes')} bar={s.fighters.tubes} unit="" nf={nf} />
            </Block>
          )}
        </div>
      )}
      {s && s.targets.length > 0 && <Targets rows={s.targets} nf={nf} />}
      {boosts && onBoosts && <Boosts choice={boosts} onChange={onBoosts} applied={s?.boosts.length ?? 0} />}
      {s && <p className="muted small">{t('stats.note')}</p>}
    </section>
  );
}

type Nf = (n: number, digits?: number) => string;

function Block({ title, children }: { title: string; children: React.ReactNode }) {
  return <div className="stat-block"><h4>{title}</h4>{children}</div>;
}

function Row({ label, value, bad, good, strong }: { label: string; value: string; bad?: boolean; good?: boolean; strong?: boolean }) {
  return (
    <div className={`stat-row${bad ? ' stat-bad' : ''}${good ? ' stat-good' : ''}`}>
      <span className="muted">{label}</span>{strong ? <strong>{value}</strong> : <span>{value}</span>}
    </div>
  );
}

function Meter({ label, bar, unit, nf }: { label: string; bar: StatBar; unit: string; nf: Nf }) {
  const over = bar.used > bar.total + 1e-6;
  const pct = bar.total > 0 ? Math.min(100, (bar.used / bar.total) * 100) : bar.used > 0 ? 100 : 0;
  return (
    <div className={`stat-meter${over ? ' stat-bad' : ''}`}>
      <div className="stat-row"><span className="muted">{label}</span><span>{nf(bar.used, 1)} / {nf(bar.total, 1)}{unit && ` ${unit}`}</span></div>
      <div className="stat-bar" role="meter" aria-label={label} aria-valuemin={0} aria-valuemax={bar.total} aria-valuenow={bar.used}>
        <div style={{ width: `${pct}%` }} />
      </div>
    </div>
  );
}

function Layer({ label, l, nf }: { label: string; l: StatLayer; nf: Nf }) {
  return (
    <tr>
      <th scope="row">{label}</th>
      <td>{nf(l.hp)}</td>
      {l.resists.map((r, i) => <td key={i} className="resist" style={{ ['--r' as string]: `${Math.max(0, Math.min(1, r)) * 100}%` }}>{nf(r * 100)}%</td>)}
    </tr>
  );
}

const UNIT: Partial<Record<TargetRow['kind'], 'pct' | 'gj' | 'hp' | 'points'>> = {
  web: 'pct', paint: 'pct', damp: 'pct', neut: 'gj', nos: 'gj', remoteCap: 'gj', remoteShield: 'hp', remoteArmor: 'hp', scram: 'points', ecm: 'points',
};

/** Weapons with their reach, e-war and remote modules: what the fit does to a target. */
function Targets({ rows, nf }: { rows: TargetRow[]; nf: Nf }) {
  const { t } = useTranslation();
  const strength = (r: TargetRow) => {
    if (r.value === null) return '';
    switch (UNIT[r.kind]) {
      case 'pct': return `${nf(r.value)}%`;
      case 'gj': return `${nf(r.value, 1)} GJ/s`;
      case 'hp': return r.valueSpooled !== null
        ? `${nf(r.value, 1)}–${nf(r.valueSpooled, 1)} HP/s`
        : `${nf(r.value, 1)} HP/s`;
      case 'points': return t('stats.points', { n: nf(r.value, 1) });
      default: return '';
    }
  };
  const km = (m: number) => nf(m / 1000, m < 10_000 ? 1 : 0);
  return (
    <div className="fit-stats-targets stat-block">
      <h4>{t('stats.onTarget')}</h4>
      <table className="target-table">
        <thead><tr><th>{t('stats.module')}</th><th>{t('stats.effect')}</th><th className="num">{t('stats.strength')}</th><th className="num">{t('stats.reach')}</th></tr></thead>
        <tbody>
          {rows.map((r) => (
            <tr key={`${r.typeId}:${r.kind}:${r.name}`}>
              <td>{r.count > 1 && `${r.count}\u00d7 `}{r.name}</td>
              <td className="muted">{t(`stats.kind.${r.kind}`)}</td>
              <td className="num">{strength(r)}</td>
              <td className="num">{r.range > 0 ? `${km(r.range)}${r.falloff > 0 ? ` + ${km(r.falloff)}` : ''} km` : ''}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

const FAMILIES: BurstFamily[] = ['shield', 'armor', 'skirmish', 'information'];

/** Fleet boosts: which burst charges, from which hull, with or without a mindlink. */
function Boosts({ choice, onChange, applied }: { choice: BoostChoice; onChange: (b: BoostChoice) => void; applied: number }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(choice.charges.length > 0);
  const opts = useApi<BoostOptions>(open ? '/api/fits/boost-options' : null);
  const toggle = (id: number) => onChange({
    ...choice, charges: choice.charges.includes(id) ? choice.charges.filter((c) => c !== id) : [...choice.charges, id],
  });
  const groups = [...new Set(opts.data?.ships.map((s) => s.group) ?? [])];
  return (
    <details className="boosts" open={open} onToggle={(e) => setOpen((e.target as HTMLDetailsElement).open)}>
      <summary>{t('stats.boosts')}{choice.charges.length > 0 && ` (${applied})`}</summary>
      {open && !opts.data && <p className="muted small">{t('app.loading')}</p>}
      {opts.data && (
        <>
          <div className="boost-families">
            {FAMILIES.map((f) => (
              <fieldset key={f}>
                <legend>{t(`stats.family.${f}`)}</legend>
                {opts.data!.charges.filter((c) => c.family === f).map((c) => (
                  <label key={c.typeId}>
                    <input type="checkbox" checked={choice.charges.includes(c.typeId)} onChange={() => toggle(c.typeId)} />
                    {c.name}
                  </label>
                ))}
              </fieldset>
            ))}
          </div>
          <div className="boost-ship">
            <label>
              {t('stats.boosterShip')}
              <select className="select" value={choice.booster ?? ''} onChange={(e) => onChange({ ...choice, booster: e.target.value ? Number(e.target.value) : null })}>
                <option value="">{t('stats.noHullBonus')}</option>
                {groups.map((g) => (
                  <optgroup key={g} label={g}>
                    {opts.data!.ships.filter((s) => s.group === g).map((s) => <option key={s.typeId} value={s.typeId}>{s.name}</option>)}
                  </optgroup>
                ))}
              </select>
            </label>
            <label>
              <input type="checkbox" checked={choice.mindlink} onChange={(e) => onChange({ ...choice, mindlink: e.target.checked })} />
              {t('stats.mindlink')}
            </label>
          </div>
          <p className="muted small">{t('stats.boostNote')}</p>
        </>
      )}
    </details>
  );
}
