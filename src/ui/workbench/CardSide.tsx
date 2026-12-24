import type { CSSProperties } from 'react';
import { CARD_ROLES, type CsCard } from '../../domain/cardBridge';
import './cardSide.css';

/** Which role a question belongs to fills the left side in its colour, with whose it is above and its group below. Desktop only. */
export function CardSide({ card, group }: { card: CsCard; group?: string }) {
  const role = card.element && CARD_ROLES[card.element];
  return (
    <aside className="cs-card-side" aria-label="What this question is about" style={role && { '--role': role.color } as CSSProperties}>
      <div>
        {card.audience && <span className={`cs-card-audience is-${card.audience}`}>{card.audience === 'personal' ? 'Personal' : 'Public'}</span>}
        {role && <><img src={`/assets/painted/role${role.name}.webp`} alt="" width={132} height={132} />
          <strong>{role.name}</strong></>}
        {group && <span className="cs-card-side-group">{group}</span>}
        {card.subject && card.subject !== group && <span className="cs-card-side-subject">{card.subject}</span>}
      </div>
    </aside>
  );
}
