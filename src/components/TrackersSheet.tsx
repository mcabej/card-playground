import { useEffect, useState, type FormEvent } from 'react'
import {
  cleanTrackerName,
  MAX_TURN,
  SEATS,
  TRACKER_LIMITS,
  TRACKER_SCOPES,
  type Action,
  type GameState,
  type Seat,
  type TrackerScope,
} from '../../shared/game.ts'

interface Props {
  state: GameState
  seat: Seat
  dispatch: (action: Action) => void
  onClose: () => void
}

const SCOPE_NAMES: Record<TrackerScope, string> = { perPlayer: 'Each player', shared: 'Shared' }

// One tap to the usual ones; anything else goes through the form.
const QUICK_ADD: { name: string; scope: TrackerScope; start: number }[] = [
  { name: 'Life', scope: 'perPlayer', start: 20 },
  { name: 'Score', scope: 'perPlayer', start: 0 },
  { name: 'Mana', scope: 'perPlayer', start: 0 },
  { name: 'Round', scope: 'shared', start: 1 },
]

/** Set up the turn marker and the trackers. Playing with them happens in the strip under the top bar. */
export function TrackersSheet({ state, seat, dispatch, onClose }: Props) {
  // The tracker whose Remove was tapped once, waiting for Confirm.
  const [confirming, setConfirming] = useState<string | null>(null)
  if (confirming && !state.trackers.some((t) => t.id === confirming)) setConfirming(null)

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => event.key === 'Escape' && onClose()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  return (
    <div className="sheet-backdrop" onClick={onClose}>
      <div
        className="sheet sheet-small"
        role="dialog"
        aria-label="Trackers and turns"
        onClick={(event) => {
          event.stopPropagation()
          // Any tap in the sheet other than on Remove itself disarms it.
          setConfirming(null)
        }}
      >
        <header className="sheet-header">
          <h2 className="sheet-name">Trackers &amp; turns</h2>
          <button type="button" className="btn btn-ghost" autoFocus onClick={onClose}>
            Close
          </button>
        </header>
        <div className="sheet-body">
          <p>They show under the top bar for both players. Either player can change any of them.</p>
          <TurnSection state={state} seat={seat} dispatch={dispatch} />
          <TrackerSection state={state} dispatch={dispatch} confirming={confirming} onConfirm={setConfirming} />
        </div>
      </div>
    </div>
  )
}

function TurnSection({ state, seat, dispatch }: Omit<Props, 'onClose'>) {
  const marker = state.turnMarker
  const [whose, setWhose] = useState<Seat>(marker?.seat ?? seat)
  const [number, setNumber] = useState(String(marker?.number ?? 1))
  const [error, setError] = useState<string | null>(null)
  // The marker moved (End turn, or the other player): start the form from where it is now.
  const [shown, setShown] = useState(marker)
  if (marker?.seat !== shown?.seat || marker?.number !== shown?.number) {
    setShown(marker)
    setError(null)
    if (marker) {
      setWhose(marker.seat)
      setNumber(String(marker.number))
    }
  }
  const nameOf = (who: Seat) => (who === seat ? `${state.players[who].name} (you)` : state.players[who].name)

  const set = (event: FormEvent) => {
    event.preventDefault()
    const n = Number(number)
    if (!Number.isInteger(n) || n < 1 || n > MAX_TURN) return setError(`The turn number must be a whole number from 1 to ${MAX_TURN}.`)
    setError(null)
    dispatch({ type: 'setTurn', seat: whose, number: n })
  }

  if (!marker) {
    return (
      <section>
        <h3 className="sheet-subheading">Turn marker</h3>
        <p className="sheet-note">Shows whose turn it is and counts the turns. It is only a marker: nothing else checks it.</p>
        <h3 className="sheet-subheading">Who goes first?</h3>
        <div className="trackers-buttons">
          {SEATS.map((who) => (
            <button key={who} type="button" className="btn" onClick={() => dispatch({ type: 'startTurns', first: who })}>
              {nameOf(who)}
            </button>
          ))}
          <button type="button" className="btn" onClick={() => dispatch({ type: 'startTurns', first: 'random' })}>
            Random
          </button>
        </div>
      </section>
    )
  }

  // "03" is turn 3: nothing to set.
  const unchanged = whose === marker.seat && Number(number) === marker.number
  return (
    <section>
      <h3 className="sheet-subheading">Turn marker</h3>
      <p className="sheet-note">
        Turn {marker.number}: {nameOf(marker.seat)}
      </p>
      <form className="turn-form" noValidate onSubmit={set}>
        <div className="segmented segmented-wide" role="group" aria-label="Whose turn">
          {SEATS.map((who) => (
            <button
              key={who}
              type="button"
              className={who === whose ? 'is-active' : ''}
              aria-pressed={who === whose}
              onClick={() => setWhose(who)}
            >
              {state.players[who].name}
            </button>
          ))}
        </div>
        <label className="form-field field-number">
          <span className="field-label">Turn</span>
          <input
            className="input"
            type="number"
            inputMode="numeric"
            min={1}
            max={MAX_TURN}
            step={1}
            value={number}
            onChange={(event) => {
              setNumber(event.target.value)
              setError(null)
            }}
          />
        </label>
        <button type="submit" className="btn btn-primary" disabled={unchanged}>
          Set
        </button>
      </form>
      {error && <p className="sheet-note trackers-error" role="alert">{error}</p>}
      <div className="trackers-buttons">
        <button type="button" className="btn" onClick={() => dispatch({ type: 'stopTurns' })}>
          Stop counting turns
        </button>
      </div>
    </section>
  )
}

interface TrackerSectionProps {
  state: GameState
  dispatch: (action: Action) => void
  confirming: string | null
  onConfirm: (trackerId: string | null) => void
}

function TrackerSection({ state, dispatch, confirming, onConfirm }: TrackerSectionProps) {
  const [name, setName] = useState('')
  const [scope, setScope] = useState<TrackerScope>('perPlayer')
  const [start, setStart] = useState('0')
  const [error, setError] = useState<string | null>(null)
  const [renaming, setRenaming] = useState<{ id: string; name: string; error: string | null } | null>(null)
  const { trackers } = state
  const full = trackers.length >= TRACKER_LIMITS.trackers
  if (renaming && !trackers.some((t) => t.id === renaming.id)) setRenaming(null)

  const add = (event: FormEvent) => {
    event.preventDefault()
    const problem = nameProblem(state, name) ?? startProblem(start)
    if (problem) return setError(problem)
    setError(null)
    dispatch({ type: 'addTracker', name: cleanTrackerName(name)!, scope, start: Number(start) })
    setName('')
  }

  const rename = (event: FormEvent) => {
    event.preventDefault()
    if (!renaming) return
    const tracker = trackers.find((t) => t.id === renaming.id)
    if (cleanTrackerName(renaming.name) === tracker?.name) return setRenaming(null)
    const problem = nameProblem(state, renaming.name, renaming.id)
    if (problem) return setRenaming({ ...renaming, error: problem })
    dispatch({ type: 'renameTracker', trackerId: renaming.id, name: cleanTrackerName(renaming.name)! })
    setRenaming(null)
  }

  const quick = QUICK_ADD.filter((preset) => !nameTaken(state, preset.name))

  return (
    <section>
      <h3 className="sheet-subheading">
        Trackers · {trackers.length} of {TRACKER_LIMITS.trackers}
      </h3>
      {trackers.length > 0 && (
        <ul className="trackers-rows">
          {trackers.map((tracker) =>
            renaming?.id === tracker.id ? (
              <li key={tracker.id} className="trackers-row">
                <form className="trackers-rename" onSubmit={rename}>
                  <input
                    className="input"
                    aria-label={`New name for ${tracker.name}`}
                    value={renaming.name}
                    maxLength={TRACKER_LIMITS.name}
                    autoFocus
                    onChange={(event) => setRenaming({ ...renaming, name: event.target.value, error: null })}
                  />
                  <button type="submit" className="btn btn-primary">
                    Save
                  </button>
                  <button type="button" className="btn btn-ghost" onClick={() => setRenaming(null)}>
                    Cancel
                  </button>
                </form>
                {renaming.error && <p className="sheet-note trackers-error" role="alert">{renaming.error}</p>}
              </li>
            ) : (
              <li key={tracker.id} className="trackers-row">
                <span className="set-row-info">
                  <span className="set-row-name">{tracker.name}</span>
                  <span className="set-row-count">
                    {SCOPE_NAMES[tracker.scope]} · starts at {tracker.start}
                  </span>
                </span>
                <button type="button" className="btn" onClick={() => setRenaming({ id: tracker.id, name: tracker.name, error: null })}>
                  Rename
                </button>
                {confirming === tracker.id ? (
                  <button type="button" className="btn btn-danger" onClick={() => dispatch({ type: 'removeTracker', trackerId: tracker.id })}>
                    Confirm
                  </button>
                ) : (
                  <button
                    type="button"
                    className="btn btn-ghost"
                    onClick={(event) => {
                      // Keep the sheet's tap handler from disarming it straight away.
                      event.stopPropagation()
                      onConfirm(tracker.id)
                    }}
                  >
                    Remove
                  </button>
                )}
              </li>
            ),
          )}
        </ul>
      )}

      <h3 className="sheet-subheading">Add a tracker</h3>
      {full ? (
        <p className="sheet-note">A game holds up to {TRACKER_LIMITS.trackers} trackers. Remove one to add another.</p>
      ) : (
        <>
          {quick.length > 0 && (
            <div className="trackers-buttons">
              {quick.map((preset) => (
                <button
                  key={preset.name}
                  type="button"
                  className="btn"
                  onClick={() => dispatch({ type: 'addTracker', ...preset })}
                >
                  + {preset.name} <span className="trackers-preset-note">{preset.scope === 'shared' ? `shared, ${preset.start}` : preset.start}</span>
                </button>
              ))}
            </div>
          )}
          <form className="trackers-add" noValidate onSubmit={add}>
            <label className="form-field">
              <span className="field-label">Name</span>
              <input
                className="input"
                value={name}
                maxLength={TRACKER_LIMITS.name}
                placeholder="Life, Gold, Round…"
                onChange={(event) => {
                  setName(event.target.value)
                  setError(null)
                }}
              />
            </label>
            <div className="field-row">
              <div className="form-field">
                <span className="field-label">One value for</span>
                <div className="segmented segmented-wide" role="group" aria-label="One value for">
                  {TRACKER_SCOPES.map((option) => (
                    <button
                      key={option}
                      type="button"
                      className={option === scope ? 'is-active' : ''}
                      aria-pressed={option === scope}
                      onClick={() => setScope(option)}
                    >
                      {SCOPE_NAMES[option]}
                    </button>
                  ))}
                </div>
              </div>
              <label className="form-field field-number">
                <span className="field-label">Starts at</span>
                <input
                  className="input"
                  type="number"
                  min={TRACKER_LIMITS.min}
                  max={TRACKER_LIMITS.max}
                  step={1}
                  value={start}
                  onChange={(event) => {
                    setStart(event.target.value)
                    setError(null)
                  }}
                />
              </label>
            </div>
            {error && <p className="sheet-note trackers-error" role="alert">{error}</p>}
            <button type="submit" className="btn btn-primary">
              Add tracker
            </button>
          </form>
        </>
      )}
    </section>
  )
}

/** Whether another tracker already has this name in any case, as the game refuses those. */
function nameTaken(state: GameState, name: string, exceptId?: string) {
  return state.trackers.find((t) => t.id !== exceptId && t.name.toLowerCase() === name.trim().toLowerCase())
}

/** Why the game would refuse this name, in words; null when it is fine. */
function nameProblem(state: GameState, name: string, exceptId?: string): string | null {
  const clean = cleanTrackerName(name)
  if (!clean) return name.trim() ? `A name can be up to ${TRACKER_LIMITS.name} characters.` : 'Give the tracker a name.'
  const taken = nameTaken(state, clean, exceptId)
  if (taken) return `There is already a tracker called ${taken.name}.`
  return null
}

function startProblem(start: string): string | null {
  const n = Number(start)
  const { min, max } = TRACKER_LIMITS
  return start.trim() !== '' && Number.isInteger(n) && n >= min && n <= max
    ? null
    : `The starting value must be a whole number from ${min} to ${max}.`
}
