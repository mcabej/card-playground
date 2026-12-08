import { useCallback, useEffect, useRef, useState } from 'react'
import { MARKER_LIMITS, type Action, type CardInstance, type MarkerType } from '../../shared/game.ts'
import { MarkerSwatch } from './MarkersSheet.tsx'

interface Props {
  card: CardInstance
  markerTypes: MarkerType[]
  /** False when the game would refuse a change: the card is face down to this player. */
  canChange: boolean
  dispatch: (action: Action) => void
  /** Opens the Markers sheet, to make the first marker type. */
  onManage: () => void
}

/** The card sheet's markers: − and + for each counter, a switch for each tag. */
export function MarkerControls({ card, markerTypes, canChange, dispatch, onManage }: Props) {
  const { valueOf, change } = useQuickMarkers(card, markerTypes, dispatch)

  if (markerTypes.length === 0) {
    if (!canChange) return null
    return (
      <section className="sheet-section">
        <h3>Markers</h3>
        <button type="button" className="btn markers-manage" onClick={onManage}>
          Add a marker type…
        </button>
      </section>
    )
  }

  return (
    <section className="sheet-section">
      <h3>Markers</h3>
      <ul className="marker-controls">
        {markerTypes.map((type) => {
          const value = valueOf(type)
          return (
            <li key={type.id} className={`marker-control${value > 0 ? ' is-set' : ''}`}>
              <MarkerSwatch type={type} />
              <span className="marker-control-name">{type.name}</span>
              {type.kind === 'counter' ? (
                <span className="marker-control-counter">
                  {canChange && (
                    <button
                      type="button"
                      className="btn btn-round"
                      disabled={value === 0}
                      aria-label={`${type.name} minus 1`}
                      onClick={() => change(type, (now) => now - 1)}
                    >
                      −
                    </button>
                  )}
                  <span className="marker-control-value" aria-live="polite">
                    {value}
                  </span>
                  {canChange && (
                    <button
                      type="button"
                      className="btn btn-round"
                      disabled={value >= MARKER_LIMITS.max}
                      aria-label={`${type.name} plus 1`}
                      onClick={() => change(type, (now) => now + 1)}
                    >
                      +
                    </button>
                  )}
                </span>
              ) : (
                <button
                  type="button"
                  role="switch"
                  aria-checked={value > 0}
                  aria-label={type.name}
                  className={`btn marker-toggle${value > 0 ? ' is-on' : ''}`}
                  disabled={!canChange}
                  onClick={() => change(type, (now) => (now > 0 ? 0 : 1))}
                >
                  {value > 0 ? 'On' : 'Off'}
                </button>
              )}
            </li>
          )
        })}
      </ul>
      {canChange && (
        <button type="button" className="btn btn-ghost markers-manage" onClick={onManage}>
          Edit marker types…
        </button>
      )}
    </section>
  )
}

// Taps this close together go out as one action, so a run of taps is one undo step and one log line.
// A long run still goes out every MAX_WAIT_MS, so the other player sees it move.
const IDLE_MS = 350
const MAX_WAIT_MS = 1000
// A sent change the game hasn't echoed by now was refused or overtaken: show the game's value again.
const ECHO_MS = 1500

/** Where a marker's taps stand: the value tapped to, and the value already sent to the game. */
interface Burst {
  target: number
  sent: number
  sentAt: number
}

const gameValue = (card: CardInstance, markerId: string) => card.markers?.[markerId] ?? 0

/**
 * Marker taps that answer at once. In a room each action is a round trip, so the sheet shows the
 * tapped value straight away and sends the taps in batches, then goes back to the game's value once
 * it has caught up. As the trackers strip does for its values.
 */
function useQuickMarkers(card: CardInstance, markerTypes: MarkerType[], dispatch: (action: Action) => void) {
  const bursts = useRef(new Map<string, Burst>())
  // What each tapped marker shows until the game catches up: copied out of `bursts` for drawing.
  const [shown, setShown] = useState<Record<string, number>>({})
  const idleTimer = useRef<number | undefined>(undefined)
  const maxTimer = useRef<number | undefined>(undefined)
  const echoTimer = useRef<number | undefined>(undefined)
  const latest = useRef({ card, markerTypes, dispatch })
  useEffect(() => {
    latest.current = { card, markerTypes, dispatch }
  })

  const show = useCallback(() => setShown(Object.fromEntries([...bursts.current].map(([id, burst]) => [id, burst.target]))), [])

  const settle = useCallback(() => {
    let changed = false
    for (const [id, burst] of bursts.current) {
      if (burst.sent !== burst.target) continue
      const type = latest.current.markerTypes.find((t) => t.id === id)
      if (!type || gameValue(latest.current.card, id) === burst.target || Date.now() - burst.sentAt >= ECHO_MS) {
        bursts.current.delete(id)
        changed = true
      }
    }
    if (changed) show()
  }, [show])

  const flush = useCallback(() => {
    window.clearTimeout(idleTimer.current)
    window.clearTimeout(maxTimer.current)
    idleTimer.current = maxTimer.current = undefined
    const { card, markerTypes, dispatch } = latest.current
    for (const [id, burst] of bursts.current) {
      if (burst.target === burst.sent) continue
      const type = markerTypes.find((t) => t.id === id)
      if (type?.kind === 'counter') dispatch({ type: 'adjustMarker', cardId: card.id, markerId: id, delta: burst.target - burst.sent })
      else if (type) dispatch({ type: 'setTag', cardId: card.id, markerId: id, on: burst.target > 0 })
      bursts.current.set(id, { ...burst, sent: burst.target, sentAt: Date.now() })
    }
    window.clearTimeout(echoTimer.current)
    echoTimer.current = window.setTimeout(settle, ECHO_MS)
  }, [settle])

  // The game moved on: drop the taps it now shows (or whose marker type is gone).
  useEffect(settle, [card, markerTypes, settle])

  // Taps still waiting when the sheet closes are sent, not lost.
  useEffect(
    () => () => {
      flush()
      window.clearTimeout(echoTimer.current)
    },
    [flush],
  )

  const valueOf = (type: MarkerType) => shown[type.id] ?? gameValue(card, type.id)

  // Works from the last tap, not the value drawn: taps can come faster than the sheet redraws.
  const change = (type: MarkerType, update: (now: number) => number) => {
    // A new run of taps starts from the game's value, as if that had been sent already.
    const now = gameValue(card, type.id)
    const burst = bursts.current.get(type.id) ?? { target: now, sent: now, sentAt: 0 }
    const next = Math.min(MARKER_LIMITS.max, Math.max(0, update(burst.target)))
    if (next === burst.target) return
    bursts.current.set(type.id, { ...burst, target: next })
    show()
    window.clearTimeout(idleTimer.current)
    idleTimer.current = window.setTimeout(flush, IDLE_MS)
    maxTimer.current ??= window.setTimeout(flush, MAX_WAIT_MS)
  }

  return { valueOf, change }
}
