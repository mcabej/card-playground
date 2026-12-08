import { useEffect, type CSSProperties } from 'react'
import {
  canMoveCard,
  findZone,
  isSecretFrom,
  zoneId,
  zoneOwner,
  type Action,
  type CharacterDef,
  type GameState,
  type Seat,
} from '../../shared/game.ts'
import { roleColor } from '../roles.ts'

interface Props {
  cardId: string
  state: GameState
  mySeat: Seat
  dispatch: (action: Action) => void
  /** Opens the board's character editor, which outlives this sheet. */
  onEdit: (def: CharacterDef) => void
  onClose: () => void
}

/** Full card text plus big touch controls for HP and energy. Cards move by dragging. */
export function CardSheet({ cardId, state, mySeat, dispatch, onEdit, onClose }: Props) {
  const card = state.cards[cardId]
  const zone = findZone(state, cardId)

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => event.key === 'Escape' && onClose()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  const def = card && state.defs[card.defId]
  if (!card || !zone || !def) return null
  const side = zoneOwner(zone) ?? mySeat

  const adjust = (type: 'adjustHp' | 'adjustEnergy', delta: number) => dispatch({ type, cardId, delta })
  // The other player's cards: you can change HP (attacks), but not move them or touch their energy.
  const mine = canMoveCard(state, cardId, mySeat)
  // A card secret from this player is only open because practice shows hidden cards: read it, don't change it.
  const revealed = isSecretFrom(zone, mySeat)

  return (
    <div className="sheet-backdrop" onClick={onClose}>
      <div
        className="sheet"
        role="dialog"
        aria-label={def.name}
        onClick={(event) => event.stopPropagation()}
        style={{ '--role': roleColor(def.role) } as CSSProperties}
      >
        <header className="sheet-header">
          <div>
            <div className="sheet-role">{def.role}</div>
            <h2 className="sheet-name">{def.name}</h2>
          </div>
          <div className="sheet-header-buttons">
            <button type="button" className="btn" onClick={() => onEdit(def)}>
              Edit card
            </button>
            <button type="button" className="btn btn-ghost" onClick={onClose}>
              Close
            </button>
          </div>
        </header>

        <div className="sheet-body">
          <div className="counters">
            <Counter
              label="HP"
              value={card.hp}
              note={`of ${def.hp}`}
              readOnly={revealed}
              onMinus={() => adjust('adjustHp', -1)}
              onPlus={() => adjust('adjustHp', 1)}
            />
            <Counter
              label="Energy"
              value={card.energy}
              readOnly={!mine || revealed}
              onMinus={() => adjust('adjustEnergy', -1)}
              onPlus={() => adjust('adjustEnergy', 1)}
            />
          </div>

          {revealed && <p className="sheet-note">Shown because Show hidden cards is on. You can read this card but not change it.</p>}

          {!mine && !revealed && (
            <p className="sheet-note">
              {zone === 'pool' || zone === zoneId(mySeat, 'offer')
                ? `It's ${state.players[state.draftTurn].name}'s pick. You can draft when it's your turn.`
                : `This is ${state.players[side].name}'s card. Only they can move it or change its energy.`}
            </p>
          )}

          {mine && (zone === 'pool' || zone === zoneId(mySeat, 'offer')) && (
            <button
              type="button"
              className="btn btn-primary btn-block"
              onClick={() => {
                dispatch({ type: 'move', cardId, to: zoneId(mySeat, 'team') })
                onClose()
              }}
            >
              {zone === 'pool' ? 'Draft to my team' : 'Keep this one'}
            </button>
          )}

          {def.trait && (
            <section className="sheet-section">
              <h3>Trait</h3>
              <p>{def.trait}</p>
            </section>
          )}

          {def.abilities.length > 0 && (
            <section className="sheet-section">
              <h3>Abilities</h3>
              <ul className="abilities">
                {/* Names can repeat once players edit cards, so the position is the key. */}
                {def.abilities.map((ability, i) => (
                  <li key={i}>
                    <span className="ability-cost" title="Energy cost">
                      ⚡ {ability.cost}
                    </span>
                    <div>
                      <strong>{ability.name}</strong>
                      <p>{ability.text}</p>
                    </div>
                  </li>
                ))}
              </ul>
            </section>
          )}

        </div>
      </div>
    </div>
  )
}

interface CounterProps {
  label: string
  value: number
  note?: string
  readOnly?: boolean
  onMinus: () => void
  onPlus: () => void
}

function Counter({ label, value, note, readOnly = false, onMinus, onPlus }: CounterProps) {
  return (
    <div className="counter">
      <div className="counter-label">{label}</div>
      <div className="counter-row">
        {!readOnly && (
          <button type="button" className="btn btn-round" onClick={onMinus} aria-label={`${label} minus 1`}>
            −
          </button>
        )}
        <div className="counter-value">
          {value}
          {note && <small>{note}</small>}
        </div>
        {!readOnly && (
          <button type="button" className="btn btn-round" onClick={onPlus} aria-label={`${label} plus 1`}>
            +
          </button>
        )}
      </div>
    </div>
  )
}
