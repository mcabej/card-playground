import type { CSSProperties } from 'react'
import type { CardInstance, CharacterDef } from '../../shared/game.ts'
import { roleColor } from '../roles.ts'

export type CardSize = 'sm' | 'md'

interface Props {
  def: CharacterDef
  card: CardInstance
  size: CardSize
}

/** The face of a character card. Purely visual: dragging and tapping are handled by the wrapper. */
export function CharacterCard({ def, card, size }: Props) {
  const down = card.hp === 0
  const hurt = card.hp < def.hp
  return (
    <div
      className={`card card-${size}${down ? ' is-down' : ''}`}
      style={{ '--role': roleColor(def.role) } as CSSProperties}
    >
      <div className="card-band">{def.role}</div>
      <div className="card-art" aria-hidden>
        {def.art ? <img src={def.art} alt="" draggable={false} /> : <span>{def.name.charAt(0)}</span>}
      </div>
      <div className="card-name">{def.name}</div>
      <div className="card-stats">
        <span className={`stat stat-hp${hurt ? ' is-hurt' : ''}`} title="HP">
          ♥ {card.hp}
        </span>
        <span className={`stat stat-energy${card.energy > 0 ? ' is-charged' : ''}`} title="Energy">
          ⚡ {card.energy}
        </span>
      </div>
    </div>
  )
}
