import { useRef } from 'react'
import {
  MAX_TURN,
  otherSeat,
  TRACKER_LIMITS,
  trackerSides,
  type Action,
  type GameState,
  type Seat,
  type Tracker,
  type TrackerSide,
} from '../../shared/game.ts'
import type { PendingTaps } from '../game/usePendingTaps.ts'

interface Props {
  state: GameState
  seat: Seat
  /** For End turn: the board's, which sends waiting taps first. */
  dispatch: (action: Action) => void
  /** The board's quick changes, which batch the − and + taps. */
  taps: PendingTaps
}

/**
 * A thin band under the top bar with the turn marker and the trackers, on both screens. It shows
 * only when there is something in it, so a game without them keeps all its height for the cards.
 */
export function TableStrip({ state, seat, dispatch, taps }: Props) {
  const { trackers, turnMarker } = state
  const valueOf = (tracker: Tracker, side: TrackerSide) => taps.valueOf({ kind: 'tracker', trackerId: tracker.id, side })
  const adjust = (tracker: Tracker, side: TrackerSide, step: number) => taps.tap({ kind: 'tracker', trackerId: tracker.id, side }, step)
  const lastEndTurn = useRef(0)
  if (trackers.length === 0 && !turnMarker) return null
  const nameOf = (side: TrackerSide) => (side === seat ? 'You' : side === 'shared' ? '' : state.players[side].name)
  // Your own value first, so it is always in the same place.
  const sidesOf = (tracker: Tracker) => (tracker.scope === 'shared' ? trackerSides('shared') : [seat, otherSeat(seat)])

  return (
    <div className="table-strip" role="region" aria-label="Turn and trackers">
      {turnMarker && (
        <div className={`turn-chip${turnMarker.seat === seat ? ' is-mine' : ''}`} role="status">
          <span className="turn-chip-text">
            <small>Turn {turnMarker.number}</small>
            <strong>{turnMarker.seat === seat ? 'Your turn' : `${state.players[turnMarker.seat].name}'s turn`}</strong>
          </span>
          <button
            type="button"
            className={`btn${turnMarker.seat === seat ? ' btn-primary' : ''}`}
            disabled={turnMarker.number >= MAX_TURN}
            onClick={() => {
              // A double tap ends one turn. The turn number sent covers a room that hasn't answered
              // yet; this covers one that has, where the second tap would send the new turn's number.
              if (Date.now() - lastEndTurn.current < END_TURN_PAUSE_MS) return
              lastEndTurn.current = Date.now()
              dispatch({ type: 'endTurn', turn: turnMarker.number })
            }}
          >
            End turn
          </button>
        </div>
      )}
      {trackers.length > 0 && (
        <ul className="tracker-list">
          {trackers.map((tracker) => (
            <li key={tracker.id} className="tracker" aria-label={tracker.name}>
              <span className="tracker-name">{tracker.name}</span>
              {sidesOf(tracker).map((side) => {
                const value = valueOf(tracker, side)
                const who = nameOf(side)
                const label = who ? `${who === 'You' ? 'Your' : `${who}'s`} ${tracker.name}` : tracker.name
                return (
                  <span key={side} className={`tracker-value${side === seat ? ' is-mine' : ''}`}>
                    <button
                      type="button"
                      className="tracker-step"
                      aria-label={`${label} down 1`}
                      disabled={value <= TRACKER_LIMITS.min}
                      onClick={() => adjust(tracker, side, -1)}
                    >
                      −
                    </button>
                    <span className="tracker-number" aria-label={`${label}: ${value}`} aria-live="polite">
                      {who && <small>{who}</small>}
                      {value}
                    </span>
                    <button
                      type="button"
                      className="tracker-step"
                      aria-label={`${label} up 1`}
                      disabled={value >= TRACKER_LIMITS.max}
                      onClick={() => adjust(tracker, side, 1)}
                    >
                      +
                    </button>
                  </span>
                )
              })}
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

const END_TURN_PAUSE_MS = 800
