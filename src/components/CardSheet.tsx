import { useEffect, type CSSProperties } from 'react'
import {
  boardFull,
  canMoveCard,
  findZone,
  firstFreeSlot,
  isRowZone,
  reserveName,
  reserveZone,
  zoneId,
  zoneName,
  zoneOwner,
  type Action,
  type GameState,
  type Seat,
  type SeatZoneKind,
  type ZoneId,
} from '../../shared/game.ts'
import { roleColor } from '../roles.ts'

interface Props {
  cardId: string
  state: GameState
  mySeat: Seat
  dispatch: (action: Action) => void
  onClose: () => void
}

const MOVE_TARGETS: SeatZoneKind[] = ['vanguard', 'rearguard', 'team', 'defeated']

/** Full card text plus big touch controls for HP, energy and moving the card. */
export function CardSheet({ cardId, state, mySeat, dispatch, onClose }: Props) {
  const card = state.cards[cardId]
  const zone = findZone(state, cardId)

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => event.key === 'Escape' && onClose()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  if (!card || !zone) return null
  const def = state.defs[card.defId]
  // A card in the pool goes to my side; otherwise it stays on its owner's side.
  const side = zoneOwner(zone) ?? mySeat
  const sideName = side === mySeat ? 'My' : `${state.players[side].name}'s`
  const targets: ZoneId[] = MOVE_TARGETS.map((kind) => zoneId(side, kind))
  targets.push(reserveZone(state.mode, side))

  const adjust = (type: 'adjustHp' | 'adjustEnergy', delta: number) => dispatch({ type, cardId, delta })
  // The other player's cards: you can change HP (attacks), but not move them or touch their energy.
  const mine = canMoveCard(state, cardId, mySeat)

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
          <button type="button" className="btn btn-ghost" onClick={onClose}>
            Close
          </button>
        </header>

        <div className="sheet-body">
          <div className="counters">
            <Counter
              label="HP"
              value={card.hp}
              note={`of ${def.hp}`}
              onMinus={() => adjust('adjustHp', -1)}
              onPlus={() => adjust('adjustHp', 1)}
            />
            <Counter
              label="Energy"
              value={card.energy}
              readOnly={!mine}
              onMinus={() => adjust('adjustEnergy', -1)}
              onPlus={() => adjust('adjustEnergy', 1)}
            />
          </div>

          {!mine && (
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

          <section className="sheet-section">
            <h3>Trait</h3>
            <p>{def.trait}</p>
          </section>

          <section className="sheet-section">
            <h3>Abilities</h3>
            <ul className="abilities">
              {def.abilities.map((ability) => (
                <li key={ability.name}>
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

          {mine && (
            <section className="sheet-section">
              <h3>Move to</h3>
              <div className="move-buttons">
                {targets.map((target) => {
                  const rowFull = isRowZone(target) && firstFreeSlot(state, target) === null
                  // Arriving from off the board also needs room under the board limit.
                  const boardIsFull = isRowZone(target) && !isRowZone(zone) && boardFull(state, side)
                  const full = rowFull || boardIsFull
                  const name =
                    target === 'pool'
                      ? 'Pool'
                      : target === reserveZone(state.mode, side)
                        ? `${sideName} ${reserveName(state.mode)}`
                        : `${sideName} ${zoneName(target)}`
                  return (
                    <button
                      key={target}
                      type="button"
                      className="btn"
                      disabled={target === zone || full}
                      onClick={() => {
                        dispatch({ type: 'move', cardId, to: target })
                        onClose()
                      }}
                    >
                      {target === zone || !full ? name : `${name} (${boardIsFull ? 'board full' : 'full'})`}
                    </button>
                  )
                })}
              </div>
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
