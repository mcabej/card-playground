import { useCallback, useEffect, useRef, useState, type RefObject } from 'react'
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
import { addTap, flushTaps, hasPendingTaps, NO_TAPS, noteOther, settleTaps, shownValue, undoTaps, type Taps } from '../game/pendingTaps.ts'
import type { GameApi } from '../game/useLocalGame.ts'

/** What the board asks of the strip's waiting taps. */
export interface TapControl {
  /** Before any other action is sent: waiting taps go first, so the room sees moves in the order they were made. */
  beforeAction: () => void
  /** After it: its number, or null when it wasn't sent. */
  afterAction: (id: number | null) => void
  /** Undo, minding the taps (see undoTaps). */
  undo: () => void
}

interface Props {
  state: GameState
  seat: Seat
  /** For End turn: the board's, which sends waiting taps first. */
  dispatch: (action: Action) => void
  /** The game's own dispatch, undo and answers, for the taps. */
  game: Pick<GameApi, 'dispatch' | 'outcomeOf' | 'undo'>
  /** Set to the strip's TapControl while it is mounted. */
  controlRef?: RefObject<TapControl | null>
  /** Whether taps are waiting to be sent or answered: Undo has something to take back then. */
  onPendingChange?: (pending: boolean) => void
}

/**
 * A thin band under the top bar with the turn marker and the trackers, on both screens. It shows
 * only when there is something in it, so a game without them keeps all its height for the cards.
 */
export function TableStrip({ state, seat, dispatch, game, controlRef, onPendingChange }: Props) {
  const { trackers, turnMarker } = state
  const { valueOf, adjust } = useQuickAdjust(state, game, controlRef, onPendingChange)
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

// A pause after a tap this long sends the run; a long run still goes out every MAX_WAIT_MS, so the
// other player sees it move.
const IDLE_MS = 350
const MAX_WAIT_MS = 1000
const END_TURN_PAUSE_MS = 800

/**
 * − and + that answer at once. In a room each action is a round trip, so the strip shows the room's
 * value plus the taps it doesn't have yet, and sends the taps in batches. The room numbers its
 * answers, so a sent batch stops being added exactly when the state that has it in arrives.
 */
function useQuickAdjust(
  state: GameState,
  game: Props['game'],
  controlRef: RefObject<TapControl | null> | undefined,
  onPendingChange: ((pending: boolean) => void) | undefined,
) {
  const { dispatch: send, outcomeOf } = game
  const taps = useRef<Taps>(NO_TAPS)
  // A copy of `taps` for drawing.
  const [shown, setShown] = useState<Taps>(NO_TAPS)
  const idleTimer = useRef<number | undefined>(undefined)
  const maxTimer = useRef<number | undefined>(undefined)
  const latest = useRef({ state, game })
  useEffect(() => {
    latest.current = { state, game }
  })

  const commit = useCallback((next: Taps) => {
    if (next === taps.current) return
    taps.current = next
    setShown(next)
  }, [])

  const stopTimers = useCallback(() => {
    window.clearTimeout(idleTimer.current)
    window.clearTimeout(maxTimer.current)
    idleTimer.current = maxTimer.current = undefined
  }, [])

  // Sends the waiting taps with `send`: the dispatch of the player who tapped them (practice can switch seats).
  const flushWith = useCallback(
    (send: GameApi['dispatch']) => {
      stopTimers()
      commit(flushTaps(taps.current, latest.current.state.trackers, send))
    },
    [stopTimers, commit],
  )

  const timedFlush = useCallback(() => {
    // Held while Undo waits for the room's answer, so the taps don't reach the room before that undo.
    // The answer settles below, which starts the timer again.
    if (taps.current.undoAfter !== null) return stopTimers()
    flushWith(latest.current.game.dispatch)
  }, [stopTimers, flushWith])

  // A new state or answer: drop what the room has dealt with, send an undo that was waiting on it,
  // and send taps still waiting (after a reconnect, or after Undo's wait).
  useEffect(() => {
    const settled = settleTaps(taps.current, outcomeOf, state.trackers)
    commit(settled.taps)
    if (settled.undo) latest.current.game.undo()
    if (settled.taps.unsent.length > 0 && idleTimer.current === undefined) idleTimer.current = window.setTimeout(timedFlush, IDLE_MS)
  }, [state, outcomeOf, commit, timedFlush])

  useEffect(() => onPendingChange?.(hasPendingTaps(shown, outcomeOf)), [shown, outcomeOf, onPendingChange])

  // Taps waiting when the player changes (practice's seat switch) or the strip goes away are sent as
  // the player who tapped them.
  useEffect(() => () => flushWith(send), [send, flushWith])

  useEffect(() => {
    if (!controlRef) return
    controlRef.current = {
      beforeAction: () => flushWith(latest.current.game.dispatch),
      afterAction: (id) => commit(noteOther(taps.current, id)),
      undo: () => {
        const { game } = latest.current
        const next = undoTaps(taps.current, game.outcomeOf)
        commit(next.taps)
        if (next.taps.unsent.length === 0) stopTimers()
        if (next.undo) game.undo()
      },
    }
    return () => {
      controlRef.current = null
    }
  }, [controlRef, flushWith, commit, stopTimers])

  useEffect(() => stopTimers, [stopTimers])

  const valueOf = (tracker: Tracker, side: TrackerSide) => shownValue(shown, tracker, side, outcomeOf)

  const adjust = (tracker: Tracker, side: TrackerSide, step: number) => {
    const next = addTap(taps.current, tracker, side, step, outcomeOf)
    if (next === taps.current) return
    commit(next)
    window.clearTimeout(idleTimer.current)
    idleTimer.current = window.setTimeout(timedFlush, IDLE_MS)
    maxTimer.current ??= window.setTimeout(timedFlush, MAX_WAIT_MS)
  }

  return { valueOf, adjust }
}
