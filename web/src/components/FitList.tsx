import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import type { CheckResponse, FitBadge, FitSummary } from '../api/types';
import { badgesFor } from '../lib/characters';
import { CharacterDots } from './CharacterDots';
import { groupByRole, hasLabels } from '../lib/roles';
import { typeIcon } from '../lib/format';
import { StatusBadge } from './StatusBadge';
import { FoldHeading } from './FoldHeading';
import { useCollapsed } from '../lib/skills';

/** A doctrine's fits, under role headings when any fit has a role. */
export function FitList({ fits, badges, checking, showBadges, foldKey, check, forceOpen = false }: {
  fits: FitSummary[];
  /** Keeps folded roles apart per doctrine. */
  foldKey: string;
  badges: Record<string, FitBadge> | undefined;
  checking: boolean;
  showBadges: boolean;
  /** The account-wide check: with more than one character, each gets a dot per fit. */
  check?: CheckResponse | null;
  /** Show every role open (search results), whatever was folded. */
  forceOpen?: boolean;
}) {
  const many = (check?.characters.length ?? 0) > 1;
  const { t } = useTranslation();
  const groups = groupByRole(fits);
  const headed = hasLabels(groups);
  const { isOpen, toggle } = useCollapsed('roles');
  return (
    <>
      {groups.map(([role, list]) => (
        <div key={role ?? ''} className="role-group">
          {headed && <FoldHeading className="role-head" label={role ?? t('fit.noRole')} count={list.length}
            open={forceOpen || isOpen(`${foldKey}:${role ?? ''}`)} onToggle={() => toggle(`${foldKey}:${role ?? ''}`)} />}
          {(!headed || forceOpen || isOpen(`${foldKey}:${role ?? ''}`)) && <ul className="fit-list">
            {list.map((f) => (
              <li key={f.id}>
                <img className="type-icon" alt="" loading="lazy" src={typeIcon(f.shipTypeId)} />
                <Link to={`/fits/${f.id}`}>{f.name}</Link>
                <span className="muted small">{f.shipName}</span>
                <span className="spacer" />
                {checking ? <span className="muted small">{t('status.checking')}</span>
                  : showBadges && <>
                    {/* Several characters: a portrait each, status and time on hover. One: the badge. */}
                    {many ? <CharacterDots characters={badgesFor(check, f.id)} />
                      : !check?.error && <StatusBadge badge={badges?.[f.id]} />}
                  </>}
              </li>
            ))}
          </ul>}
        </div>
      ))}
    </>
  );
}
