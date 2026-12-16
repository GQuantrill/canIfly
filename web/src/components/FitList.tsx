import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import type { FitBadge } from '../api/types';
import { groupByRole } from '../lib/roles';
import { typeIcon } from '../lib/format';
import { StatusBadge } from './StatusBadge';

export interface FitRow { id: number; name: string; role: string | null; shipTypeId: number; shipName: string }

/** A doctrine's fits, under role headings when any fit has a role. */
export function FitList({ fits, badges, checking, showBadges }: {
  fits: FitRow[];
  badges: Record<string, FitBadge> | undefined;
  checking: boolean;
  showBadges: boolean;
}) {
  const { t } = useTranslation();
  const groups = groupByRole(fits);
  const headed = groups.some(([role]) => typeof role === 'string');
  return (
    <>
      {groups.map(([role, list]) => (
        <div key={role ?? ''} className="role-group">
          {headed && <h4 className="role-head">{role ?? t('fit.noRole')}</h4>}
          <ul className="fit-list">
            {list.map((f) => (
              <li key={f.id}>
                <img className="type-icon" alt="" src={typeIcon(f.shipTypeId)} />
                <Link to={`/fits/${f.id}`}>{f.name}</Link>
                <span className="muted small">{f.shipName}</span>
                <span className="spacer" />
                {checking ? <span className="muted small">{t('status.checking')}</span>
                  : showBadges && <StatusBadge badge={badges?.[f.id]} />}
              </li>
            ))}
          </ul>
        </div>
      ))}
    </>
  );
}
