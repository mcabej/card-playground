import { useEffect, type CSSProperties } from 'react'
import {
  canChangeEnergy,
  canMoveCard,
  canPick,
  findZone,
  isSecretFrom,
  zoneId,
  zoneOwner,
  zoneWord,
  type Action,
  type CharacterDef,
  type GameState,
  type Seat,
} from '../../shared/game.ts'
import type { PendingTaps } from '../game/usePendingTaps.ts'
import { roleColor } from '../roles.ts'
import { MarkerControls } from './MarkerControls.tsx'

interface Props {
  cardId: string
  state: GameState
  mySeat: Seat
  dispatch: (action: Action) => void
  /** The board's quick changes, for the markers: they outlive this sheet, so taps go out after it closes. */
  taps: PendingTaps
  /** A child sheet is open. Keep this sheet mounted so focus can return to its opener. */
  hidden: boolean
  /** Opens the board's character editor, which outlives this sheet. */
  onEdit: (def: CharacterDef) => void
  /** Opens the Markers sheet, which manages the marker types. */
  onManageMarkers: () => void
  onClose: () => void
}

/** Full card text plus big touch controls for HP and energy. Cards move by dragging. */
export function CardSheet({ cardId, state, mySeat, dispatch, taps, hidden, onEdit, onManageMarkers, onClose }: Props) {
  const card = state.cards[cardId]
  const zone = findZone(state, cardId)

  useEffect(() => {
    if (hidden) return
    const onKey = (event: KeyboardEvent) => event.key === 'Escape' && onClose()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [hidden, onClose])

  const def = card && state.defs[card.defId]
  if (!card || !zone || !def) return null
  const side = zoneOwner(zone) ?? mySeat

  const adjust = (type: 'adjustHp' | 'adjustEnergy', delta: number) => dispatch({ type, cardId, delta })
  // Anyone can change HP (attacks); moving a card and its energy follow the own-side rule.
  const movable = canMoveCard(state, cardId, mySeat)
  // Taking a card from the pool or your choices also waits for your pick, while the turn order is on.
  const pickZone = zone === 'pool' || zone === zoneId(mySeat, 'offer')
  const myPick = canPick(state, mySeat)
  const otherSide = side !== mySeat
  // A card secret from this player is only open because practice shows hidden cards: read it, don't change it.
  const revealed = isSecretFrom(state, zone, mySeat)

  return (
    <div className="sheet-backdrop" hidden={hidden} onClick={onClose}>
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
              readOnly={!canChangeEnergy(state, cardId, mySeat)}
              onMinus={() => adjust('adjustEnergy', -1)}
              onPlus={() => adjust('adjustEnergy', 1)}
            />
          </div>

          {revealed && <p className="sheet-note">Shown because Show hidden cards is on. You can read this card but not change it.</p>}

          {!revealed && pickZone && !myPick && (
            <p className="sheet-note">{`It's ${state.players[state.draftTurn].name}'s pick. You can draft when it's your turn.`}</p>
          )}

          {!revealed && !pickZone && !movable && (
            <p className="sheet-note">{`This is ${state.players[side].name}'s card. Only they can move it or change its energy.`}</p>
          )}

          {!revealed && otherSide && movable && (
            <p className="rule-off">Own side only is off: you can move this card and change its energy.</p>
          )}

          {pickZone && myPick && (
            <button
              type="button"
              className="btn btn-primary btn-block"
              onClick={() => {
                dispatch({ type: 'move', cardId, to: zoneId(mySeat, 'team') })
                onClose()
              }}
            >
              {zone === 'pool' ? `Draft to my ${zoneWord(state, 'team')}` : 'Keep this one'}
            </button>
          )}

          <MarkerControls
            key={cardId}
            card={card}
            markerTypes={state.markerTypes}
            // The game's own check for markers, as for HP: any card this player can see.
            canChange={!revealed}
            taps={taps}
            onManage={onManageMarkers}
          />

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
