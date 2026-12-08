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

interface Props {
  state: GameState
  seat: Seat
  dispatch: (action: Action) => void
  /** Set to a function that sends the taps still waiting, so Undo can send them before it undoes. */
  flushRef?: RefObject<(() => void) | null>
  /** Whether taps are waiting to be sent or confirmed: Undo has something to take back then. */
  onPendingChange?: (pending: boolean) => void
}

/**
 * A thin band under the top bar with the turn marker and the trackers, on both screens. It shows
 * only when there is something in it, so a game without them keeps all its height for the cards.
 */
export function TableStrip({ state, seat, dispatch, flushRef, onPendingChange }: Props) {
  const { trackers, turnMarker } = state
  const { valueOf, adjust } = useQuickAdjust(state, dispatch, flushRef, onPendingChange)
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

/** Taps on one value that the game doesn't show yet. */
interface Pending {
  /** Tapped but not sent: they go out together, so a run of taps is one action and one undo step. */
  unsent: number
  /** Sent, each with the game it was sent from: the room answers every action with a new game state, so the next one has it in. */
  sent: { delta: number; from: GameState; at: number }[]
}

// A pause after a tap this long sends the run; a long run still goes out every MAX_WAIT_MS, so the
// other player sees it move.
const IDLE_MS = 350
const MAX_WAIT_MS = 1000
// A sent change still not answered by then never will be (practice mode answers a refused action
// with no new state): stop adding it.
const STALE_MS = 5000
const END_TURN_PAUSE_MS = 800
// The log lines of the two actions that start the game afresh, keeping tracker ids but resetting values.
const FRESH_GAME = /^(started a new game|loaded (the card set|a card set))\b/

const clamp = (value: number) => Math.min(TRACKER_LIMITS.max, Math.max(TRACKER_LIMITS.min, value))
const pendingKey = (trackerId: string, side: TrackerSide) => `${trackerId}:${side}`
const gameValue = (tracker: Tracker, side: TrackerSide) => tracker.values[side] ?? tracker.start
/** What the taps add on top of `state`: those not sent yet, and those sent from it (a later state has them in). */
const offsetOf = (pending: Pending | undefined, state: GameState) =>
  pending ? pending.unsent + pending.sent.reduce((sum, sent) => sum + (sent.from === state ? sent.delta : 0), 0) : 0

/**
 * − and + that answer at once. In a room each action is a round trip, so the strip shows the game's
 * value plus the taps it doesn't include yet, and sends the taps in batches. A sent batch counts as
 * included once the next game state arrives. That is wrong only when another state (the other
 * player's move) overtakes the room's answer: the value then dips back for that one round trip.
 */
function useQuickAdjust(
  state: GameState,
  dispatch: (action: Action) => void,
  flushRef: RefObject<(() => void) | null> | undefined,
  onPendingChange: ((pending: boolean) => void) | undefined,
) {
  const pending = useRef(new Map<string, Pending>())
  // A copy of `pending` for drawing. Sent taps count only on the state they were sent from, so the
  // frame that brings the game's answer doesn't add them twice before the effect below drops them.
  const [shown, setShown] = useState<Record<string, Pending>>({})
  const idleTimer = useRef<number | undefined>(undefined)
  const maxTimer = useRef<number | undefined>(undefined)
  const staleTimer = useRef<number | undefined>(undefined)
  const newestLog = useRef(state.log.at(-1)?.id ?? 0)
  const latest = useRef({ state, dispatch, onPendingChange })
  useEffect(() => {
    latest.current = { state, dispatch, onPendingChange }
  })

  const show = useCallback(() => {
    for (const [key, entry] of pending.current) if (entry.unsent === 0 && entry.sent.length === 0) pending.current.delete(key)
    setShown(Object.fromEntries(pending.current))
    latest.current.onPendingChange?.(pending.current.size > 0)
  }, [])

  const dropStale = useCallback(() => {
    const now = Date.now()
    for (const [key, entry] of pending.current) {
      pending.current.set(key, { ...entry, sent: entry.sent.filter((sent) => now - sent.at < STALE_MS) })
    }
    show()
  }, [show])

  // Sends the waiting taps as `send`, the player they were tapped as (practice mode can switch seats).
  const flushAs = useCallback(
    (send: (action: Action) => void) => {
      window.clearTimeout(idleTimer.current)
      window.clearTimeout(maxTimer.current)
      idleTimer.current = maxTimer.current = undefined
      const { state } = latest.current
      for (const [key, entry] of pending.current) {
        if (entry.unsent === 0) continue
        const [trackerId, side] = key.split(':') as [string, TrackerSide]
        if (!state.trackers.some((t) => t.id === trackerId)) continue
        send({ type: 'adjustTracker', trackerId, side, delta: entry.unsent })
        pending.current.set(key, { unsent: 0, sent: [...entry.sent, { delta: entry.unsent, from: state, at: Date.now() }] })
      }
      show()
      window.clearTimeout(staleTimer.current)
      staleTimer.current = window.setTimeout(dropStale, STALE_MS)
    },
    [show, dropStale],
  )

  // A new game state: what was sent before it is in it now. Taps for a tracker that has gone, or for
  // a game that started afresh, are dropped rather than landing on something else.
  useEffect(() => {
    const fresh = state.log.some((entry) => entry.id > newestLog.current && FRESH_GAME.test(entry.text))
    newestLog.current = state.log.at(-1)?.id ?? 0
    if (pending.current.size === 0) return
    for (const [key, entry] of pending.current) {
      const trackerId = key.split(':')[0]
      if (fresh || !state.trackers.some((t) => t.id === trackerId)) pending.current.delete(key)
      else pending.current.set(key, { ...entry, sent: entry.sent.filter((sent) => sent.from === state) })
    }
    show()
  }, [state, show])

  // Taps waiting when the player changes (practice's seat switch) or the strip goes away are sent as
  // the player who tapped them.
  useEffect(() => () => flushAs(dispatch), [dispatch, flushAs])

  useEffect(() => {
    if (!flushRef) return
    // For Undo, which takes the taps back straight after: nothing of them is left to add. (Practice
    // mode applies both at once and lands on the very state the taps were sent from, so no new state
    // would ever say so.)
    flushRef.current = () => {
      flushAs(latest.current.dispatch)
      pending.current.clear()
      show()
    }
    return () => {
      flushRef.current = null
    }
  }, [flushRef, flushAs, show])

  useEffect(() => () => window.clearTimeout(staleTimer.current), [])

  const valueOf = (tracker: Tracker, side: TrackerSide) =>
    clamp(gameValue(tracker, side) + offsetOf(shown[pendingKey(tracker.id, side)], state))

  const adjust = (tracker: Tracker, side: TrackerSide, step: number) => {
    const key = pendingKey(tracker.id, side)
    const entry = pending.current.get(key) ?? { unsent: 0, sent: [] }
    const game = gameValue(tracker, side)
    const offset = offsetOf(entry, state)
    const next = clamp(clamp(game + offset) + step)
    if (next === clamp(game + offset)) return
    // Measured from the game's value now, so taps never push the total past the limits unseen.
    pending.current.set(key, { ...entry, unsent: entry.unsent + (next - game - offset) })
    show()
    window.clearTimeout(idleTimer.current)
    idleTimer.current = window.setTimeout(() => flushAs(latest.current.dispatch), IDLE_MS)
    maxTimer.current ??= window.setTimeout(() => flushAs(latest.current.dispatch), MAX_WAIT_MS)
  }

  return { valueOf, adjust }
}
