import { useCallback, useEffect, useRef, useState } from 'react'
import {
  otherSeat,
  TRACKER_LIMITS,
  trackerSides,
  type Action,
  type GameState,
  type Seat,
  type Tracker,
  type TrackerSide,
} from '../../shared/game.ts'

interface Props {
  state: GameState
  seat: Seat
  dispatch: (action: Action) => void
}

/**
 * A thin band under the top bar with the turn marker and the trackers, on both screens. It shows
 * only when there is something in it, so a game without them keeps all its height for the cards.
 */
export function TableStrip({ state, seat, dispatch }: Props) {
  const { trackers, turnMarker } = state
  const { valueOf, adjust } = useQuickAdjust(trackers, dispatch)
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
            // The turn on screen, so a double tap ends it once rather than skipping the next player's.
            onClick={() => dispatch({ type: 'endTurn', turn: turnMarker.number })}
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

/** Taps on one value not yet confirmed by the game: the value they started from, and how far they moved it. */
interface Burst {
  base: number
  delta: number
  /** How much of `delta` has gone out as actions. */
  sent: number
  sentAt: number
}

// Taps this close together go out as one action, so a run of taps is one undo step. A long run still
// goes out every MAX_WAIT_MS, so the other player sees it move.
const IDLE_MS = 350
const MAX_WAIT_MS = 1000
// A sent change the game hasn't echoed by now was refused or overtaken: show the game's value again.
const ECHO_MS = 1500

const clamp = (value: number) => Math.min(TRACKER_LIMITS.max, Math.max(TRACKER_LIMITS.min, value))
const burstKey = (trackerId: string, side: TrackerSide) => `${trackerId}:${side}`
const gameValue = (tracker: Tracker, side: TrackerSide) => tracker.values[side] ?? tracker.start

/**
 * − and + that answer at once. In a room each action is a round trip, so the strip shows the tapped
 * value straight away and sends the taps in batches, then hands back to the game's value once it
 * has caught up.
 */
function useQuickAdjust(trackers: Tracker[], dispatch: (action: Action) => void) {
  const bursts = useRef(new Map<string, Burst>())
  // What each tapped value shows until the game catches up: copied out of `bursts` for drawing.
  const [shown, setShown] = useState<Record<string, number>>({})
  const idleTimer = useRef<number | undefined>(undefined)
  const maxTimer = useRef<number | undefined>(undefined)
  const echoTimer = useRef<number | undefined>(undefined)
  const latest = useRef({ trackers, dispatch })
  useEffect(() => {
    latest.current = { trackers, dispatch }
  })

  const show = useCallback(
    () => setShown(Object.fromEntries([...bursts.current].map(([key, burst]) => [key, clamp(burst.base + burst.delta)]))),
    [],
  )

  const settle = useCallback(() => {
    let changed = false
    for (const [key, burst] of bursts.current) {
      if (burst.sent !== burst.delta) continue
      const [trackerId, side] = key.split(':') as [string, TrackerSide]
      const tracker = latest.current.trackers.find((t) => t.id === trackerId)
      const caughtUp = tracker && gameValue(tracker, side) === clamp(burst.base + burst.delta)
      if (!tracker || caughtUp || Date.now() - burst.sentAt >= ECHO_MS) {
        bursts.current.delete(key)
        changed = true
      }
    }
    if (changed) show()
  }, [show])

  const flush = useCallback(() => {
    window.clearTimeout(idleTimer.current)
    window.clearTimeout(maxTimer.current)
    idleTimer.current = maxTimer.current = undefined
    for (const [key, burst] of bursts.current) {
      if (burst.delta === burst.sent) continue
      const [trackerId, side] = key.split(':') as [string, TrackerSide]
      latest.current.dispatch({ type: 'adjustTracker', trackerId, side, delta: burst.delta - burst.sent })
      bursts.current.set(key, { ...burst, sent: burst.delta, sentAt: Date.now() })
    }
    window.clearTimeout(echoTimer.current)
    echoTimer.current = window.setTimeout(settle, ECHO_MS)
  }, [settle])

  // The game moved on: drop the taps it now shows (or whose tracker is gone).
  useEffect(settle, [trackers, settle])

  // Taps still waiting when the strip goes away are sent, not lost.
  useEffect(
    () => () => {
      flush()
      window.clearTimeout(echoTimer.current)
    },
    [flush],
  )

  const valueOf = (tracker: Tracker, side: TrackerSide) => shown[burstKey(tracker.id, side)] ?? gameValue(tracker, side)

  const adjust = (tracker: Tracker, side: TrackerSide, step: number) => {
    const key = burstKey(tracker.id, side)
    const burst = bursts.current.get(key) ?? { base: gameValue(tracker, side), delta: 0, sent: 0, sentAt: 0 }
    const next = clamp(burst.base + burst.delta + step)
    if (next === clamp(burst.base + burst.delta)) return
    bursts.current.set(key, { ...burst, delta: next - burst.base })
    show()
    window.clearTimeout(idleTimer.current)
    idleTimer.current = window.setTimeout(flush, IDLE_MS)
    maxTimer.current ??= window.setTimeout(flush, MAX_WAIT_MS)
  }

  return { valueOf, adjust }
}
